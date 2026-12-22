import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useFileExplorerStore } from "@/shared/stores/fileExplorer";
import { useEditorStore } from "@/shared/stores/editor";
import { useFileExplorer } from "@/features/sidebar/hooks/useFileExplorer";
import { useOpenRepositoriesStore } from "@/shared/stores/openRepositories";
import { entryToNode, type DirEntry } from "@/shared/lib/rootFolder";
import { restoreTabs } from "@/app/restoreTabs";

export function useWorkspaceRestore(): void {
  const fileExplorerHydrated = useFileExplorerStore((s) => s._hasHydrated);
  const editorHydrated = useEditorStore((s) => s._hasHydrated);
  const { selectRoot } = useFileExplorer();
  const didRun = useRef(false);

  useEffect(() => {
    if (didRun.current) return;
    if (!fileExplorerHydrated || !editorHydrated) return;
    didRun.current = true;
    const fileExplorer = useFileExplorerStore.getState();

    async function restoreRoot() {
      const folderParam = new URLSearchParams(window.location.search).get("folder");
      if (folderParam) {
        // Window labels are reused; drop editor state persisted for a previous folder.
        if (fileExplorer.rootPath && fileExplorer.rootPath !== folderParam) {
          useEditorStore.setState({ unrestored: null });
          useOpenRepositoriesStore.getState().clear();
        }
        await selectRoot(folderParam);
        return;
      }

      const cliPath = await invoke<string | null>("get_cli_project_path");
      if (cliPath) {
        await selectRoot(cliPath);
        return;
      }

      if (!fileExplorer.rootPath) return;
      try {
        const entries = await invoke<DirEntry[]>("list_directory", { path: fileExplorer.rootPath });
        fileExplorer.setTree(entries.map(entryToNode));
        useOpenRepositoriesStore.getState().add(fileExplorer.rootPath);
      } catch {
        // Folder no longer exists; drop it and fall back to the next open repository.
        const next = useOpenRepositoriesStore.getState().remove(fileExplorer.rootPath);
        if (!next || !(await selectRoot(next))) fileExplorer.setRootPath(null);
      }
    }

    void restoreRoot().finally(restoreTabs);
  }, [fileExplorerHydrated, editorHydrated, selectRoot]);
}
