import { selectRootFolder } from "@/shared/hooks/useFileExplorer";
import { REPOSITORY_SELECT_SHORTCUTS, TAB_SELECT_SHORTCUTS } from "@/shared/lib/shortcuts";
import type { ShortcutActions } from "@/shared/hooks/useGlobalShortcuts";
import { useOpenRepositoriesStore } from "@/shared/stores/openRepositories";

/// Shows the tab at this position in the active space; false lets the key through when there is none.
export function selectTabAt(index: number): boolean {
  const { spaces, activeSpaceId, activateTab } = useOpenRepositoriesStore.getState();
  const space = spaces.find((candidate) => candidate.id === activeSpaceId);
  const tab = space?.tabs[index];
  if (!space || !tab) return false;
  activateTab(space.id, tab.id);
  return true;
}

export function tabSelectActions(): ShortcutActions {
  return Object.fromEntries(
    TAB_SELECT_SHORTCUTS.map((id, index) => [id, () => selectTabAt(index)]),
  ) as ShortcutActions;
}

/// Switches to the repository at this position in the bar; false when there is none.
export function selectRepositoryAt(index: number): boolean {
  const { paths, activePath } = useOpenRepositoriesStore.getState();
  const path = paths[index];
  if (!path) return false;
  if (path !== activePath) void selectRootFolder(path);
  return true;
}

export function repositorySelectActions(): ShortcutActions {
  return Object.fromEntries(
    REPOSITORY_SELECT_SHORTCUTS.map((id, index) => [id, () => selectRepositoryAt(index)]),
  ) as ShortcutActions;
}
