import { listen } from "@tauri-apps/api/event";
import { useEffect } from "react";

import { sessionCwd } from "@/features/ai/worktree/cwd";
import { isAcpActive } from "@/shared/lib/ai/acp";
import { pinnedSessionEngine, resolveEffectiveEngine } from "@/shared/lib/ai/sessionEngine";
import { unlistenQuietly } from "@/shared/lib/unlisten";
import { useActiveSessionMeta } from "@/features/ai/chat/useActiveSessionMeta";
import { useAIStore } from "@/shared/stores/ai";
import { useSettingsStore } from "@/shared/stores/settings";

import {
  ACP_CONFIG_OPTIONS_EVENT,
  useAcpSessionOptionsStore,
  type AcpConfigOption,
} from "./sessionOptions";
import { useAcpSignInStore } from "./signIn";

export interface CliSessionOptions {
  providerId: string;
  providerName: string;
  options: AcpConfigOption[];
  loading: boolean;
  error: string | null;
  setOption: (configId: string, value: string) => void;
  /** Runs one of the CLI's sign-in methods and starts the session after it. */
  signIn: (methodId: string) => void;
}

/// Options of the active coding CLI session, or null when the chat does not run over ACP.
export function useCliSessionOptions(): CliSessionOptions | null {
  const globalCLIProvider = useAIStore((state) => state.activeCLIProvider);
  const activeProvider = useAIStore((state) => state.activeProvider);
  const activeModel = useAIStore((state) => state.activeModel);
  const providers = useAIStore((state) => state.providers);
  const cliManifests = useAIStore((state) => state.cliManifests);
  const activeChatSessionId = useAIStore((state) => state.activeChatSessionId);
  const session = useActiveSessionMeta();
  const experimentalAcp = useSettingsStore((state) => state.experimental.acp);

  const activeCLIProvider = resolveEffectiveEngine(pinnedSessionEngine(session), {
    activeCLIProvider: globalCLIProvider,
    activeProvider,
    activeModel,
    providers,
  }).cliProviderId;
  const acpActive = isAcpActive(cliManifests, activeCLIProvider, experimentalAcp);
  const workEnvironments = useAIStore((state) => state.workEnvironments);
  const cwd = session ? sessionCwd(session, workEnvironments, session.rootPath) : null;

  const options = useAcpSessionOptionsStore((state) =>
    activeChatSessionId ? state.bySession[activeChatSessionId] : undefined,
  );
  const loading = useAcpSessionOptionsStore((state) =>
    activeChatSessionId ? (state.loading[activeChatSessionId] ?? false) : false,
  );
  const error = useAcpSessionOptionsStore((state) =>
    activeChatSessionId ? (state.errors[activeChatSessionId] ?? null) : null,
  );

  const allowChildSessions = session?.kind !== "ask";
  useEffect(() => {
    if (!acpActive || !activeCLIProvider || !activeChatSessionId || !cwd) return;
    void useAcpSessionOptionsStore
      .getState()
      .load(activeCLIProvider, activeChatSessionId, cwd, allowChildSessions);
  }, [acpActive, activeCLIProvider, activeChatSessionId, allowChildSessions, cwd]);

  useEffect(() => {
    if (!acpActive) return;
    let unlisten: (() => void) | undefined;
    let active = true;

    void (async () => {
      unlisten = await listen<{ chatSessionId: string; options: AcpConfigOption[] }>(
        ACP_CONFIG_OPTIONS_EVENT,
        (event) =>
          useAcpSessionOptionsStore
            .getState()
            .receive(event.payload.chatSessionId, event.payload.options),
      );
      if (!active) {
        void unlistenQuietly(unlisten);
        unlisten = undefined;
      }
    })();

    return () => {
      active = false;
      void unlistenQuietly(unlisten);
    };
  }, [acpActive]);

  if (!acpActive || !activeCLIProvider || !activeChatSessionId) return null;

  return {
    providerId: activeCLIProvider,
    providerName:
      cliManifests.find((manifest) => manifest.id === activeCLIProvider)?.name ?? activeCLIProvider,
    options: options ?? [],
    loading,
    error,
    setOption: (configId, value) =>
      void useAcpSessionOptionsStore
        .getState()
        .setOption(activeCLIProvider, activeChatSessionId, configId, value),
    signIn: (methodId) => {
      if (!cwd) return;
      void useAcpSignInStore
        .getState()
        .signIn(activeCLIProvider, activeChatSessionId, cwd, allowChildSessions, methodId);
    },
  };
}
