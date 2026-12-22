import { useAgentFilesStore } from "@/features/ai/store/agentSheetStore";
import { openGitHistory } from "@/features/gitHistory/openGitHistory";
import { useLayoutStore } from "@/shared/layout/store";
import type { SidebarTab } from "@/shared/layout/tree/types";
import { requestSearchFocus } from "@/shared/lib/searchFocus";
import { resolveUiMode, useUiModeStore } from "@/shared/mode";
import { useFileExplorerStore } from "@/shared/stores/fileExplorer";
import { useOpenRepositoriesStore } from "@/shared/stores/openRepositories";

function inAgents(): boolean {
  const { uiMode } = useUiModeStore.getState();
  return resolveUiMode(uiMode, useFileExplorerStore.getState().rootPath !== null) === "agents";
}

/** Shows or hides the views where the user is: over the agents as a drawer, else as the sidebar. */
function setViewsOpen(open: boolean): void {
  if (inAgents()) useAgentFilesStore.getState().setOpen(open);
  else useLayoutStore.getState().setSidebarCollapsed(!open);
}

/** Shows the history as a tab beside the files; a drawer would cover it, so it steps aside. */
function showHistory(): void {
  openGitHistory();
  useAgentFilesStore.getState().setOpen(false);
  if (inAgents()) useOpenRepositoriesStore.getState().activateTabKind("code");
  const { sidebar, setSidebarCollapsed } = useLayoutStore.getState();
  if (!sidebar.pinned) setSidebarCollapsed(true);
}

/** Opens a view from anywhere in the window. */
export function showSidebarView(view: SidebarTab): void {
  if (view === "git") {
    showHistory();
    return;
  }
  useLayoutStore.getState().setSidebarTab(view);
  setViewsOpen(true);
  if (view === "search") requestSearchFocus();
}

/** Opens a view, or closes it when it is the one on screen. */
export function toggleSidebarView(view: SidebarTab): void {
  const { sidebar } = useLayoutStore.getState();
  const open = inAgents() ? useAgentFilesStore.getState().open : !sidebar.collapsed;
  if (open && sidebar.tab === view) setViewsOpen(false);
  else showSidebarView(view);
}
