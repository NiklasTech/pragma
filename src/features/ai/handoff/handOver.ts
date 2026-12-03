import type { ChatSession, CLIManifest } from "@/shared/stores/ai";

import { deliverTerminalPrompt } from "../children/terminalPrompt";
import { createTerminalSession } from "../panes/launch";
import { useAgentsPanesStore } from "../panes/store";
import { useAgentStatesStore } from "../state/agentStates";
import { cancelTerminal } from "../terminal/runner";
import { isGeneratedTerminalTitle } from "../terminal/title";
import { dismissHandoff } from "./store";

/**
 * Ends the CLI in the pane and starts another CLI in its place, in the same working folder,
 * with the brief as its first prompt.
 */
export async function handOverToCli(
  paneRootPath: string,
  leafId: string,
  session: ChatSession,
  fromName: string,
  manifest: CLIManifest,
  brief: string,
): Promise<void> {
  const next = await createTerminalSession(session.rootPath, manifest, {
    ...(isGeneratedTerminalTitle(session.title, fromName) ? {} : { title: session.title }),
    environment: { sameEnvironmentAs: session },
  });
  cancelTerminal(session.id);
  // The ended session no longer waits for anything; the new one carries the work.
  useAgentStatesStore.getState().apply(session.id, "idle");
  dismissHandoff(session.id, "handed-over");
  deliverTerminalPrompt(next.id, brief, { keepLines: true });
  useAgentsPanesStore.getState().assignSession(paneRootPath, leafId, next.id);
}
