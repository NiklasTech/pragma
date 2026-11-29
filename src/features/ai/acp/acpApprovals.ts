import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";

import type { BackendToolDiff } from "@/shared/lib/ai/protocol";
import { unlistenQuietly } from "@/shared/lib/unlisten";
import { useAIStore } from "@/shared/stores/ai";
import { useSettingsStore } from "@/shared/stores/settings";

const PERMISSION_EVENT = "acp_request_permission";
const CANCELLED_EVENT = "acp_permission_cancelled";

export type ApprovalDecision = "allow" | "allow_always" | "deny";

/** A permission request a coding CLI sent over ACP. */
export interface AcpApproval {
  chatSessionId: string;
  toolCallId: string;
  toolName: string;
  args?: unknown;
  description?: string;
  /** The agent's name for "always allow"; absent when it offers no such option. */
  alwaysLabel?: string;
  /** The file changes the agent asks to make. */
  diffs?: BackendToolDiff[];
}

interface AcpApprovalsState {
  bySession: Record<string, AcpApproval[]>;
}

export const useAcpApprovalsStore = create<AcpApprovalsState>()(() => ({ bySession: {} }));

export function addAcpApproval(approval: AcpApproval): void {
  useAcpApprovalsStore.setState((state) => ({
    bySession: {
      ...state.bySession,
      [approval.chatSessionId]: [...(state.bySession[approval.chatSessionId] ?? []), approval],
    },
  }));
}

/// Drops the requests a cancelled turn answered for the CLI.
export function dropAcpApprovals(chatSessionId: string, toolCallIds: string[]): void {
  useAcpApprovalsStore.setState((state) => ({
    bySession: {
      ...state.bySession,
      [chatSessionId]: (state.bySession[chatSessionId] ?? []).filter(
        (item) => !toolCallIds.includes(item.toolCallId),
      ),
    },
  }));
}

function removeAcpApproval(chatSessionId: string, toolCallId: string): boolean {
  const approvals = useAcpApprovalsStore.getState().bySession[chatSessionId] ?? [];
  if (!approvals.some((item) => item.toolCallId === toolCallId)) return false;
  useAcpApprovalsStore.setState((state) => ({
    bySession: {
      ...state.bySession,
      [chatSessionId]: approvals.filter((item) => item.toolCallId !== toolCallId),
    },
  }));
  return true;
}

export async function resolveAcpApproval(
  chatSessionId: string,
  toolCallId: string,
  decision: ApprovalDecision,
): Promise<void> {
  if (!removeAcpApproval(chatSessionId, toolCallId)) return;
  // The CLI may have ended meanwhile; answering a request it dropped is harmless.
  await invoke("cli_acp_approve", { req: { tool_call_id: toolCallId, decision } }).catch(() => {});
}

/** Collects permission requests from coding CLIs, or allows them at once in yolo mode. */
export function useAcpApprovalRequests(): void {
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let unlistenCancelled: (() => void) | undefined;
    let active = true;

    void (async () => {
      try {
        unlistenCancelled = await listen<{ chatSessionId: string; toolCallIds: string[] }>(
          CANCELLED_EVENT,
          (event) => dropAcpApprovals(event.payload.chatSessionId, event.payload.toolCallIds),
        );
        unlisten = await listen<AcpApproval>(PERMISSION_EVENT, (event) => {
          const approval = event.payload;
          // Every window hears the event; only the one that holds the session shows it.
          const known = useAIStore
            .getState()
            .chatSessions.some((session) => session.id === approval.chatSessionId);
          if (!known) return;
          addAcpApproval(approval);
          if (useSettingsStore.getState().ai.yoloMode) {
            void resolveAcpApproval(approval.chatSessionId, approval.toolCallId, "allow");
          }
        });
      } catch {
        // Tauri is unavailable outside the desktop runtime.
      }
      if (!active) {
        void unlistenQuietly(unlisten);
        void unlistenQuietly(unlistenCancelled);
        unlisten = undefined;
        unlistenCancelled = undefined;
      }
    })();

    return () => {
      active = false;
      void unlistenQuietly(unlisten);
      void unlistenQuietly(unlistenCancelled);
    };
  }, []);
}
