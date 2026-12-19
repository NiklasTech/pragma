import { useEffect, useMemo, useRef } from "react";
import { create } from "zustand";

import {
  repositoryEnvironments,
  repositorySessions,
  useAIStore,
  type ChatSession,
  type WorkEnvironment,
} from "@/shared/stores/ai";
import { useFileExplorerStore } from "@/shared/stores/fileExplorer";
import { useOpenRepositoriesStore } from "@/shared/stores/openRepositories";

/// The loaded sessions of one repository, the active one unless a root is given.
export function useRepositorySessions(rootPath?: string): ChatSession[] {
  const activeRoot = useFileExplorerStore((state) => state.rootPath) ?? "default";
  const root = rootPath ?? activeRoot;
  const chatSessions = useAIStore((state) => state.chatSessions);
  return useMemo(() => repositorySessions(chatSessions, root), [chatSessions, root]);
}

/// The work environments of one repository, the active one unless a root is given.
export function useRepositoryEnvironments(rootPath?: string): WorkEnvironment[] {
  const activeRoot = useFileExplorerStore((state) => state.rootPath) ?? "default";
  const root = rootPath ?? activeRoot;
  const environments = useAIStore((state) => state.workEnvironments);
  return useMemo(() => repositoryEnvironments(environments, root), [environments, root]);
}

/** Open repositories whose sessions are in memory; before that, a missing session means nothing. */
export const useLoadedRepositoriesStore = create<{ paths: string[] }>()(() => ({ paths: [] }));

function setLoaded(path: string, loaded: boolean): void {
  useLoadedRepositoriesStore.setState((state) => {
    const others = state.paths.filter((item) => item !== path);
    return { paths: loaded ? [...others, path] : others };
  });
}

/// Loads the sessions of every open repository and drops those of a closed one from memory.
export function useOpenRepositorySessions(): void {
  const paths = useOpenRepositoriesStore((state) => state.paths);
  const loadedRef = useRef(new Set<string>());

  useEffect(() => {
    const { loadSessions, unloadSessions } = useAIStore.getState();
    const loaded = loadedRef.current;
    for (const path of paths) {
      if (loaded.has(path)) continue;
      loaded.add(path);
      void loadSessions(path, { activate: false })
        .then(() => {
          if (loaded.has(path)) setLoaded(path, true);
        })
        .catch(() => {});
    }
    for (const path of loaded) {
      if (paths.includes(path)) continue;
      loaded.delete(path);
      unloadSessions(path);
      setLoaded(path, false);
    }
  }, [paths]);
}
