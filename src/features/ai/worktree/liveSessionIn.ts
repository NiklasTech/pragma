import { useAgentStatesStore } from "@/features/ai/state/agentStates";
import { getTerminalEntryStatus } from "@/features/ai/terminal/runner";
import { useAIStore } from "@/shared/stores/ai";

import { folderHasLiveSession } from "./liveSessions";

/** Whether an agent session runs or waits in the worktree right now. */
export function liveSessionIn(worktreePath: string): boolean {
  const { chatSessions, workEnvironments } = useAIStore.getState();
  const states = useAgentStatesStore.getState().entries;
  return folderHasLiveSession(worktreePath, chatSessions, workEnvironments, (id) => {
    const state = states[id]?.state;
    return getTerminalEntryStatus(id) === "running" || state === "working" || state === "needs-you";
  });
}
