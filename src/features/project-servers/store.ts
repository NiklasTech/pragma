import { create } from "zustand";
import { persist } from "zustand/middleware";

import { useRunConfigStore, type RunConfig, type RunProcess } from "@/shared/stores/runConfig";

/** The page or folder the code view's preview offers to start servers for. */
export interface ServerTarget {
  /** The folder whose commands come first. */
  folder: string;
  /** The page that cannot be shown on its own; null when the user asked for the servers. */
  page: string | null;
}

interface ProjectServersState {
  target: ServerTarget | null;
  /** What the user started for a folder last time. */
  choices: Record<string, RunConfig[]>;
  show: (target: ServerTarget | null) => void;
  choose: (folder: string, configs: RunConfig[]) => void;
}

export const useProjectServers = create<ProjectServersState>()(
  persist(
    (set) => ({
      target: null,
      choices: {},
      show: (target) => set({ target }),
      choose: (folder, configs) =>
        set((state) => ({ choices: { ...state.choices, [folder]: configs } })),
    }),
    {
      name: "pragma.project-servers.v1",
      partialize: (state) => ({ choices: state.choices }),
    },
  ),
);

/** The newest process of each command in this project, in the order of the commands. */
export function processesOf(
  processes: readonly RunProcess[],
  configs: readonly RunConfig[],
  rootPath: string,
): RunProcess[] {
  return configs.flatMap((config) => {
    const own = processes.filter(
      (process) =>
        process.rootPath === rootPath &&
        process.configName === config.name &&
        process.command === config.command,
    );
    return own.length > 0 ? [own[own.length - 1]] : [];
  });
}

/** Whether a server of the last choice for this folder runs already. */
export function runsFor(folder: string, rootPath: string): boolean {
  const configs = useProjectServers.getState().choices[folder] ?? [];
  return processesOf(useRunConfigStore.getState().processes, configs, rootPath).some(
    (process) => process.status === "running",
  );
}
