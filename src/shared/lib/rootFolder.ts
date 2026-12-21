import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { toast } from "sonner";
import { errorText } from "@/shared/lib/errorText";
import { useFileExplorerStore, type FileSystemNode } from "@/shared/stores/fileExplorer";
import { useOpenRepositoriesStore } from "@/shared/stores/openRepositories";
import { useSettingsStore } from "@/shared/stores/settings";

export interface DirEntry {
  path: string;
  name: string;
  is_directory: boolean;
  is_file: boolean;
}

export function entryToNode(entry: DirEntry): FileSystemNode {
  return {
    path: entry.path,
    name: entry.name,
    isDirectory: entry.is_directory,
    isFile: entry.is_file,
    children: entry.is_directory ? [] : undefined,
  };
}

/// Lists the folders a restored explorer state shows expanded, parents before their children.
export async function loadExpandedDirs(rootPath: string): Promise<void> {
  const dirs = [...useFileExplorerStore.getState().expandedDirs].sort(
    (a, b) => a.length - b.length,
  );
  for (const dir of dirs) {
    if (useFileExplorerStore.getState().rootPath !== rootPath) return;
    if (!findNode(useFileExplorerStore.getState().tree, dir)) continue;
    try {
      const entries = await invoke<DirEntry[]>("list_directory", { path: dir });
      const store = useFileExplorerStore.getState();
      if (store.rootPath !== rootPath) return;
      store.setDirChildren(dir, entries.map(entryToNode));
    } catch {
      useFileExplorerStore.getState().collapseDir(dir);
    }
  }
}

/// Opens the folder, or asks for one, and makes it the active repository.
export async function selectRootFolder(targetPath?: string): Promise<boolean> {
  let path: string | null = targetPath ?? null;
  if (!path) {
    try {
      path = await open({ multiple: false, directory: true });
    } catch (err) {
      toast.error(`Failed to open dialog: ${errorText(err)}`);
      return false;
    }
  }
  if (typeof path !== "string" || path.length === 0) return false;
  const store = useFileExplorerStore.getState();
  store.setIsLoading(true);
  try {
    // Listing first rejects paths that are missing or not a directory before they are added.
    const entries = await invoke<DirEntry[]>("list_directory", { path });
    const repositoryPath = useOpenRepositoriesStore.getState().add(path);
    store.setRootPath(repositoryPath);
    store.setTree(entries.map(entryToNode));
    void loadExpandedDirs(repositoryPath);
    useSettingsStore.getState().addRecentFolder(repositoryPath);
    return true;
  } catch (err) {
    toast.error(errorText(err));
    return false;
  } finally {
    store.setIsLoading(false);
  }
}

export function findNode(nodes: FileSystemNode[], path: string): FileSystemNode | null {
  for (const n of nodes) {
    if (n.path === path) return n;
    if (n.children) {
      const found = findNode(n.children, path);
      if (found) return found;
    }
  }
  return null;
}
