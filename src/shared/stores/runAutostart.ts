import { invoke } from "@tauri-apps/api/core";
import { isWorkspaceWindow } from "@/shared/lib/windowScope";
import { useRunConfigStore, type RunConfig, type RunProcess } from "./runConfig";
import { useFolderTrustStore } from "./workspaceSettings/trust";

/** Folders whose autostart processes were already started in this app session. */
const started = new Set<string>();

/** The configs to start with the project: marked autostart and not running there yet. */
export function pickAutostart(
  configs: readonly RunConfig[],
  processes: readonly RunProcess[],
  rootPath: string,
): RunConfig[] {
  return configs.filter(
    (config) =>
      config.autostart &&
      !processes.some(
        (p) => p.rootPath === rootPath && p.configName === config.name && p.status === "running",
      ),
  );
}

/** Starts the open folder's autostart processes once per session, only in a trusted folder. */
export async function autostartProcesses(rootPath: string): Promise<void> {
  if (started.has(rootPath) || !isWorkspaceWindow()) return;
  const status = await invoke<{ trusted: boolean | null }>("workspace_trust_status", {
    rootPath,
  }).catch(() => ({ trusted: null }));
  const store = useRunConfigStore.getState();
  if (status.trusted !== true || store.workspaceRoot !== rootPath || started.has(rootPath)) return;
  started.add(rootPath);
  for (const config of pickAutostart(store.configs, store.processes, rootPath)) {
    await useRunConfigStore.getState().startConfig(config);
  }
}

let trustSubscribed = false;

/** A folder trusted after it opened gets its autostart processes then. */
export function initRunAutostart(): void {
  if (trustSubscribed) return;
  trustSubscribed = true;
  useFolderTrustStore.subscribe((state, previous) => {
    if (state.trusted && !previous.trusted && state.rootPath) {
      void autostartProcesses(state.rootPath);
    }
  });
}
