import { toast } from "sonner";

import { showSystemNotification } from "@/features/ai/notifications/notifier";
import { resolveDefaultTerminalPanelId } from "@/shared/lib/terminal-panels";
import { isWorkspaceWindow } from "@/shared/lib/windowScope";
import { useRunConfigStore, type RunConfig, type RunProcess } from "@/shared/stores/runConfig";
import { processLabel } from "@/shared/stores/runProcesses";
import { useTerminalStore } from "@/shared/stores/terminal";
import { useLayoutStore } from "@/shared/layout";
import { useUiModeStore } from "@/shared/mode";

export interface CrashedServer {
  process: RunProcess;
  /** Pragma starts it again by itself (auto-restart is on). */
  restarting: boolean;
}

/**
 * Servers that were running and failed between two states of the store. Tasks are left out:
 * a failing test run is a result, shown on its row, not a crash.
 */
export function crashedServers(
  previous: readonly RunProcess[],
  next: readonly RunProcess[],
  configs: readonly RunConfig[],
): CrashedServer[] {
  const before = new Map(previous.map((p) => [p.id, p.status]));
  return next.flatMap((process) => {
    if (process.status !== "failed" || before.get(process.id) !== "running") return [];
    const config = configs.find((c) => c.name === process.configName);
    if (config?.kind === "task") return [];
    return [{ process, restarting: config?.autoRestart === true }];
  });
}

function showOutput(process: RunProcess): void {
  useUiModeStore.getState().setUiMode("editor");
  const layout = useLayoutStore.getState();
  if (layout.terminal.mode === "hidden") layout.setTerminalMode("docked-bottom");
  useRunConfigStore.getState().setActiveProcess(process.id);
  useTerminalStore
    .getState()
    .addRunSession(
      process.id,
      process.configName,
      process.command,
      resolveDefaultTerminalPanelId(),
    );
}

function notify({ process, restarting }: CrashedServer): void {
  const state = useRunConfigStore.getState();
  const name = processLabel(process, state.workspaceRoot);
  const code = process.exitCode !== null ? ` with exit code ${process.exitCode}` : "";
  const title = `${name} stopped${code}`;
  const description = restarting ? "Restarting it." : undefined;
  toast.error(title, {
    description,
    action: { label: "Show output", onClick: () => showOutput(process) },
    cancel:
      restarting || process.rootPath !== state.workspaceRoot
        ? undefined
        : {
            label: "Restart",
            onClick: () => {
              const config = [...state.configs, ...state.detectedConfigs].find(
                (c) => c.name === process.configName,
              );
              if (config) void useRunConfigStore.getState().startConfig(config);
            },
          },
  });
  if (!document.hasFocus()) {
    void showSystemNotification(title, description ?? "The server crashed.", true);
  }
}

let started = false;

/** Tells the user when a running server crashes: a toast, and a system notice when away. */
export function initRunCrashNotices(): void {
  if (started || !isWorkspaceWindow()) return;
  started = true;
  useRunConfigStore.subscribe((state, previous) => {
    if (state.processes === previous.processes) return;
    for (const crash of crashedServers(previous.processes, state.processes, [
      ...state.configs,
      ...state.detectedConfigs,
    ])) {
      notify(crash);
    }
  });
}
