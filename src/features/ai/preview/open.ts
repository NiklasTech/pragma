import { countLeaves, createPreviewLeaf, findPreviewLeaf, MAX_PANES } from "../panes/operations";
import { paneTreeKey, selectRoot, useAgentsPanesStore } from "../panes/store";

/** Shows a file in the grid's preview pane, adding one beside the agents within the cap. */
export function openAgentPreview(rootPath: string, path: string, focus: boolean): boolean {
  const panes = useAgentsPanesStore.getState();
  const root = selectRoot(panes, paneTreeKey(rootPath));
  const existing = findPreviewLeaf(root);
  if (existing) {
    panes.setPreviewPath(rootPath, existing.id, path);
    if (focus) panes.focusLeaf(rootPath, existing.id);
    return true;
  }
  if (countLeaves(root) >= MAX_PANES) return false;
  panes.addPane(rootPath, createPreviewLeaf(path), focus);
  return true;
}
