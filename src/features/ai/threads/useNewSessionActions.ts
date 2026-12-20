import { useCallback } from "react";
import { toast } from "sonner";

import type { CLIManifest } from "@/shared/stores/ai";
import { cliConversationInit, createTerminalSession } from "../panes/launch";
import { createShellSession } from "../terminal/shell";
import { findLeaf } from "../panes/operations";
import { focusPaneInput } from "../panes/paneCommands";
import { paneTreeKey, selectEntry, useAgentsPanesStore } from "../panes/store";
import { activateRepository } from "../sessions/openInRepository";
import { startSession, type StartSessionRequest } from "../sessions/start";
import type { SessionMenuCliAction } from "./session-menu";

/** The kind of session that joins another session's worktree. */
export type JoinTarget =
  | { kind: "ask" | "agent" }
  | { kind: "cli"; manifest: CLIManifest; action: SessionMenuCliAction };

export interface StartTerminalOptions extends Pick<StartSessionRequest, "sameEnvironmentAs"> {
  /** The CLI's account folder; unset runs its default account. */
  accountDir?: string;
}

export interface NewSessionActions {
  startAsk: () => Promise<void>;
  startAgentCheckout: () => Promise<void>;
  startAgentWorktree: () => Promise<void>;
  startTerminal: (manifest: CLIManifest, options?: StartTerminalOptions) => Promise<void>;
  startShell: () => Promise<void>;
  startConversation: (manifest: CLIManifest, options?: { accountDir?: string }) => Promise<void>;
  joinWorktree: (environmentId: string, target: JoinTarget) => Promise<void>;
}

export function useNewSessionActions(
  rootPath: string | null,
  targetLeafId?: string,
  /** The repository whose tab takes the pane; a session of another one then joins that tab. */
  tabRoot: string | null = rootPath,
): NewSessionActions {
  const place = useCallback(
    (sessionId: string) => {
      if (!rootPath || !tabRoot) return;
      const panes = useAgentsPanesStore.getState();
      if (targetLeafId) {
        panes.assignSession(tabRoot, targetLeafId, sessionId, rootPath);
        focusPaneInput(targetLeafId);
        return;
      }

      const entry = selectEntry(panes, paneTreeKey(tabRoot));
      const focusedLeafId = entry?.focusedLeafId ?? null;
      const leaf = focusedLeafId ? findLeaf(entry?.root ?? null, focusedLeafId) : null;
      if (leaf && leaf.sessionId === null) {
        panes.assignSession(tabRoot, leaf.id, sessionId, rootPath);
      } else {
        panes.openSession(tabRoot, sessionId, rootPath);
      }
      const placed = selectEntry(useAgentsPanesStore.getState(), paneTreeKey(tabRoot));
      if (placed?.focusedLeafId) focusPaneInput(placed.focusedLeafId);
      void activateRepository(tabRoot);
    },
    [rootPath, tabRoot, targetLeafId],
  );

  const start = useCallback(
    async (request: StartSessionRequest) => {
      if (!rootPath) return;
      try {
        const session = await startSession(rootPath, request);
        place(session.id);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Could not start the session");
      }
    },
    [place, rootPath],
  );

  const startAsk = useCallback(() => start({ init: { kind: "ask" } }), [start]);

  const startAgentCheckout = useCallback(
    () => start({ init: { kind: "agent" }, environment: "checkout" }),
    [start],
  );

  const startAgentWorktree = useCallback(
    () => start({ init: { kind: "agent" }, environment: "worktree" }),
    [start],
  );

  const startTerminal = useCallback(
    async (manifest: CLIManifest, options?: StartTerminalOptions) => {
      if (!rootPath) return;
      try {
        const session = await createTerminalSession(rootPath, manifest, {
          environment: { sameEnvironmentAs: options?.sameEnvironmentAs },
          accountDir: options?.accountDir,
        });
        place(session.id);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : `Could not start ${manifest.name}`);
      }
    },
    [place, rootPath],
  );

  const startShell = useCallback(async () => {
    if (!rootPath) return;
    try {
      const session = await createShellSession(rootPath);
      place(session.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not start a shell");
    }
  }, [place, rootPath]);

  const startConversation = useCallback(
    (manifest: CLIManifest, options?: { accountDir?: string }) =>
      start({ init: cliConversationInit(manifest, options?.accountDir) }),
    [start],
  );

  const joinWorktree = useCallback(
    (environmentId: string, target: JoinTarget) => {
      const sameEnvironmentAs = { environment: "worktree" as const, environmentId };
      if (target.kind !== "cli") return start({ init: { kind: target.kind }, sameEnvironmentAs });
      if (target.action === "terminal")
        return startTerminal(target.manifest, { sameEnvironmentAs });
      return start({ init: cliConversationInit(target.manifest), sameEnvironmentAs });
    },
    [start, startTerminal],
  );

  return {
    startAsk,
    startAgentCheckout,
    startAgentWorktree,
    startTerminal,
    startShell,
    startConversation,
    joinWorktree,
  };
}
