import { useCallback, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { toast } from "sonner";
import { useFileExplorerStore, type FileSystemNode } from "@/shared/stores/fileExplorer";
import { useEditorStore } from "@/shared/stores/editor";
import { useEditorPanelId } from "@/shared/hooks/useEditorPanelId";
import { useRunConfigStore } from "@/shared/stores/runConfig";
import { autostartProcesses } from "@/shared/stores/runAutostart";
import { useGitStore } from "@/shared/stores/git";
import { useDockerStore } from "@/shared/stores/docker";
import { useOpenRepositoriesStore } from "@/shared/stores/openRepositories";
import { useSettingsStore } from "@/shared/stores/settings";
import { detectLanguage } from "@/shared/lib/language";
import { retargetTabs } from "@/features/editor/retargetTabs";
import { openNonTextFile } from "@/features/editor/preview/openPreview";
import { errorText } from "@/shared/lib/errorText";

export interface DirEntry {
  path: string;
  name: string;
  is_directory: boolean;
  is_file: boolean;
}

interface FileReadResult {
  path: string;
  name: string;
  content: string;
  encoding: string;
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

/// Explorer actions only; components that render tree state select it from the store themselves.
export function useFileExplorer() {
  const rootPath = useFileExplorerStore((s) => s.rootPath);
  const editorPanelId = useEditorPanelId();

  useEffect(() => {
    if (rootPath) {
      const runConfig = useRunConfigStore.getState();
      runConfig.setWorkspaceRoot(rootPath);
      // Every component that mounts this hook runs the effect; resetting an unchanged repository clears its status.
      const git = useGitStore.getState();
      if (git.repoPath !== rootPath) git.setRepoPath(rootPath);
      useDockerStore.getState().setWorkspaceRoot(rootPath);
      void runConfig.loadConfigs().then(() => autostartProcesses(rootPath));
      void runConfig.detectConfigs();
    }
  }, [rootPath]);

  const selectRoot = selectRootFolder;

  const loadDirectory = useCallback(async (path: string) => {
    const store = useFileExplorerStore.getState();
    store.setDirLoading(path, true);
    try {
      const entries = await invoke<DirEntry[]>("list_directory", { path });
      const children = entries.map(entryToNode);
      store.setDirChildren(path, children);
    } catch (err) {
      store.setDirError(path, String(err));
      toast.error(errorText(err));
    }
  }, []);

  const toggleDirectory = useCallback(
    async (path: string) => {
      const store = useFileExplorerStore.getState();
      const isExpanded = store.expandedDirs.has(path);
      if (isExpanded) {
        store.collapseDir(path);
        return;
      }
      store.expandDir(path);
      const node = findNode(store.tree, path);
      if (node && (!node.children || node.children.length === 0)) {
        await loadDirectory(path);
      }
    },
    [loadDirectory],
  );

  const openFileByPath = useCallback(
    async (path: string) => {
      if (openNonTextFile(path, editorPanelId)) {
        useFileExplorerStore.getState().setSelectedPath(path);
        return;
      }
      try {
        const result = await invoke<FileReadResult>("read_text_file", { path });
        useEditorStore.getState().openFile(
          {
            id: result.path,
            path: result.path,
            name: result.name,
            content: result.content,
            originalContent: result.content,
            isModified: false,
            language: detectLanguage(result.name),
            encoding: result.encoding,
          },
          editorPanelId,
        );
        useFileExplorerStore.getState().setSelectedPath(path);
      } catch (err) {
        if (openNonTextFile(path, editorPanelId, err)) return;
        toast.error(errorText(err));
      }
    },
    [editorPanelId],
  );

  const createNode = useCallback(
    async (parentPath: string, name: string, isDirectory: boolean) => {
      const separator = parentPath.includes("/") && !parentPath.includes("\\") ? "/" : "\\";
      const path = `${parentPath}${separator}${name}`;
      try {
        if (isDirectory) {
          await invoke("create_directory", { path });
        } else {
          await invoke("create_file", { path });
        }
        const node: FileSystemNode = {
          path,
          name,
          isDirectory,
          isFile: !isDirectory,
          children: isDirectory ? [] : undefined,
        };
        const store = useFileExplorerStore.getState();
        store.addNode(parentPath, node);
        if (isDirectory) {
          store.expandDir(path);
          await loadDirectory(path);
        }
      } catch (err) {
        toast.error(errorText(err));
      }
    },
    [loadDirectory],
  );

  const renameNode = useCallback(async (oldPath: string, newName: string) => {
    const parent = oldPath.substring(
      0,
      Math.max(oldPath.lastIndexOf("/"), oldPath.lastIndexOf("\\")),
    );
    const separator = oldPath.includes("/") && !oldPath.includes("\\") ? "/" : "\\";
    const newPath = `${parent}${separator}${newName}`;
    try {
      await invoke("rename_file", { oldPath, newPath });
      useFileExplorerStore.getState().renameNode(oldPath, newPath, newName);
      retargetTabs(oldPath, newPath);
    } catch (err) {
      toast.error(errorText(err));
    }
  }, []);

  const deleteNode = useCallback(async (path: string) => {
    try {
      await invoke("delete_file", { path });
      useFileExplorerStore.getState().removeNode(path);
    } catch (err) {
      toast.error(errorText(err));
    }
  }, []);

  return {
    selectRoot,
    loadDirectory,
    toggleDirectory,
    openFileByPath,
    createNode,
    renameNode,
    deleteNode,
  };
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
