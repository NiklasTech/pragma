import { invoke } from "@tauri-apps/api/core";
import { useEffect } from "react";
import { create } from "zustand";

import { getWorkspaceName } from "@/shared/lib/workspaceName";

export interface FolderState {
  path: string;
  missing: boolean;
  /** Set when the folder is a worktree of a repository that lives elsewhere. */
  worktree: { repository: string; branch: string | null } | null;
}

interface FolderStatesStore {
  states: Record<string, FolderState>;
  refresh: (paths: readonly string[]) => Promise<void>;
}

export const useFolderStates = create<FolderStatesStore>()((set) => ({
  states: {},
  refresh: async (paths) => {
    if (paths.length === 0) return;
    try {
      const found = await invoke<FolderState[]>("folder_states", { paths });
      set({ states: Object.fromEntries(found.map((state) => [state.path, state])) });
    } catch {
      // Without an answer the folders keep the names they have.
    }
  },
}));

export interface FolderLabel {
  name: string;
  /** What tells a worktree from the repository it belongs to: its branch, else its folder. */
  detail: string | null;
}

/** A worktree goes by its repository, as its folder often has a generated name. */
export function folderLabel(path: string, state: FolderState | undefined): FolderLabel {
  const folder = getWorkspaceName(path);
  if (!state?.worktree) return { name: folder, detail: null };
  return {
    name: getWorkspaceName(state.worktree.repository),
    detail: state.worktree.branch ?? folder,
  };
}

export function useFolderLabel(path: string | null): FolderLabel {
  const state = useFolderStates((store) => (path ? store.states[path] : undefined));
  return path ? folderLabel(path, state) : { name: "", detail: null };
}

/** Looks at the folders again when they change and when the window comes back to the front. */
export function useFolderStatesSync(paths: readonly string[], branch: string | null): void {
  useEffect(() => {
    const refresh = () => void useFolderStates.getState().refresh(paths);
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [paths, branch]);
}
