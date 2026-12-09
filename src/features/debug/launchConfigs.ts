import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";

import { useEditorStore } from "@/shared/stores/editor";
import { useRunConfigStore, type RunConfig } from "@/shared/stores/runConfig";
import { startAndWait } from "@/shared/stores/runStack";
import { useDebugStore } from "./store";

/** A configuration of `.vscode/launch.json`: what to start, or why Pragma cannot. */
export interface LaunchEntry {
  name: string;
  config: RunConfig | null;
  /** A task of `tasks.json` that runs first. */
  preLaunchTask: string | null;
  reason: string | null;
}

/** The path of the file open in the editor, for `${file}` and its siblings. */
export function activeEditorFile(): string | undefined {
  const { tabs, activeTabId } = useEditorStore.getState();
  const tab = tabs.find((t) => t.id === activeTabId);
  return tab?.kind === "file" ? tab.path : undefined;
}

export function loadLaunchConfigs(
  workspaceRoot: string,
  activeFile = activeEditorFile(),
): Promise<LaunchEntry[]> {
  return invoke<LaunchEntry[]>("run_launch_configs", { workspaceRoot, activeFile });
}

/**
 * Debugs a configuration of `launch.json` by name. Its variables are read again for the file open
 * now, and its `preLaunchTask` runs first and must pass.
 */
export async function startLaunchConfig(name: string): Promise<void> {
  const workspaceRoot = useRunConfigStore.getState().workspaceRoot;
  if (!workspaceRoot) return;
  const entry = (await loadLaunchConfigs(workspaceRoot)).find((item) => item.name === name);
  if (!entry?.config) {
    toast.error(`${name} cannot be debugged`, { description: entry?.reason ?? undefined });
    return;
  }
  if (entry.preLaunchTask) {
    const error = await startAndWait(entry.preLaunchTask);
    if (error) {
      toast.error(`${entry.preLaunchTask} did not pass, so ${name} was not started`, {
        description: error,
      });
      return;
    }
  }
  await useDebugStore.getState().startSession(entry.config);
}
