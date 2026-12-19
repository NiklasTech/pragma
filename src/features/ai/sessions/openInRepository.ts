import { selectRootFolder } from "@/shared/hooks/useFileExplorer";
import { useAIStore } from "@/shared/stores/ai";
import { useFileExplorerStore } from "@/shared/stores/fileExplorer";

import { showSessionInPane } from "../children/open";
import { focusInActiveSpace } from "../panes/foreignPanes";
import { useAgentsPanesStore } from "../panes/store";

/// Makes the repository active unless it already is; Agents mode then shows its pane layout.
export async function activateRepository(rootPath: string): Promise<void> {
  if ((useFileExplorerStore.getState().rootPath ?? "default") === rootPath) return;
  await selectRootFolder(rootPath);
}

/// Shows the session where the active space already has it, else in the pane layout of its repository.
export async function openInRepository(rootPath: string, sessionId: string): Promise<void> {
  if (focusInActiveSpace(sessionId)) return;
  useAgentsPanesStore.getState().openSession(rootPath, sessionId);
  await activateRepository(rootPath);
}

/// The repository a session belongs to, the active one for a session that is not loaded.
export function sessionRepository(sessionId: string): string {
  const session = useAIStore.getState().chatSessions.find((item) => item.id === sessionId);
  return session?.rootPath ?? useFileExplorerStore.getState().rootPath ?? "default";
}

/// Shows the session in the active space when it is there, else makes its repository active first.
export async function showSessionInRepository(
  sessionId: string,
  show: (rootPath: string, sessionId: string) => void = showSessionInPane,
): Promise<void> {
  if (focusInActiveSpace(sessionId)) return;
  const rootPath = sessionRepository(sessionId);
  await activateRepository(rootPath);
  show(rootPath, sessionId);
}
