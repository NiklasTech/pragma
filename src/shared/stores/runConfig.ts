import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { confirm } from "@tauri-apps/plugin-dialog";
import { crossWindowSync } from "./sync/crossWindowSync";
import { appendCapped, createRunLineSplitter, createRunOutputBatcher } from "./runOutput";
import { findServerUrl } from "./serverUrl";
import { getWindowScope, isWorkspaceWindow } from "@/shared/lib/windowScope";

export interface RunConfig {
  id?: string;
  name: string;
  command: string;
  cwd?: string;
  env: Record<string, string>;
  /** Env files relative to the process folder, loaded before `env`. Unset: `.env` when detected. */
  envFiles?: string[];
  autostart: boolean;
  autoRestart: boolean;
  icon?: string;
  detect?: string;
  /** A server keeps running; a task (tests, a build) runs once. */
  kind?: "server" | "task";
  /** Names of the processes that must be ready before this one starts. */
  dependsOn?: string[];
  debug?: {
    adapter: string;
    request?: "launch" | "attach";
    /** Program arguments appended to the command on launch. */
    args?: string[];
    host?: string;
    port?: number;
    processId?: number;
  };
}

/** The env files a process loads, with the `.env` default of a detected process. */
export function envFilesOf(config: RunConfig): string[] {
  return config.envFiles ?? (config.detect ? [".env"] : []);
}

export type RunStatus = "running" | "failed" | "stopped";

export interface RunProcess {
  id: string;
  /** Repository the process was started in; it keeps running when another one becomes active. */
  rootPath: string;
  configName: string;
  command: string;
  status: RunStatus;
  exitCode: number | null;
  output: string[];
  /** The local address a server printed when it was ready. */
  url?: string;
  /** When the run started and, once it is over, when it ended (ms since epoch). */
  startedAt?: number;
  endedAt?: number;
}

interface RunConfigState {
  configs: RunConfig[];
  detectedConfigs: RunConfig[];
  processes: RunProcess[];
  activeProcessId: string | null;
  workspaceRoot: string;
  isLoading: boolean;
  isDetecting: boolean;
}

interface RunConfigActions {
  setWorkspaceRoot: (root: string) => void;
  loadConfigs: () => Promise<void>;
  detectConfigs: () => Promise<void>;
  saveConfigs: () => Promise<void>;
  addConfig: (config: RunConfig) => void;
  updateConfig: (id: string, config: Partial<RunConfig>) => void;
  removeConfig: (id: string) => void;
  acceptDetectedConfig: (index: number) => void;
  rejectDetectedConfig: (index: number) => void;
  /** Starts the config in `rootPath`, the open folder by default. */
  startConfig: (config: RunConfig, rootPath?: string) => Promise<string | undefined>;
  stopProcess: (processId: string) => Promise<void>;
  restartProcess: (processId: string) => Promise<void>;
  setActiveProcess: (processId: string | null) => void;
  appendOutput: (processId: string, lines: string[]) => void;
  setProcessStatus: (processId: string, status: RunStatus, exitCode: number | null) => void;
  removeProcess: (processId: string) => void;
}

function extractPort(command: string): number | null {
  const explicitPatterns = [
    /--port\s*[:=]?\s*(\d+)/i,
    /-p\s*[:=]?\s*(\d+)/i,
    /PORT\s*[:=]?\s*(\d+)/i,
  ];
  for (const pattern of explicitPatterns) {
    const match = command.match(pattern);
    if (match) return parseInt(match[1], 10);
  }

  const lower = command.toLowerCase();
  if (lower.includes("next") || lower.includes("nuxt") || lower.includes("remix")) {
    return 3000;
  }
  if (lower.includes("vite") || lower.includes("nuxi")) {
    return 5173;
  }
  if (lower.includes("astro")) {
    return 4321;
  }
  if (lower.includes("gatsby")) {
    return 8000;
  }
  if (lower.includes("tauri dev")) {
    return 1420;
  }

  return null;
}

const initialState: RunConfigState = {
  configs: [],
  detectedConfigs: [],
  processes: [],
  activeProcessId: null,
  workspaceRoot: "",
  isLoading: false,
  isDetecting: false,
};

export const useRunConfigStore = create<RunConfigState & RunConfigActions>(
  crossWindowSync<RunConfigState & RunConfigActions>(
    "runConfig",
    getWindowScope(),
  )((set, get) => ({
    ...initialState,

    setWorkspaceRoot: (root) => set({ workspaceRoot: root }),

    loadConfigs: async () => {
      const { workspaceRoot } = get();
      if (!workspaceRoot) return;

      set({ isLoading: true });
      try {
        const configs = await invoke<RunConfig[]>("run_list_configs", {
          workspaceRoot,
        });
        set({ configs, isLoading: false });
      } catch {
        set({ configs: [], isLoading: false });
      }
    },

    detectConfigs: async () => {
      const { workspaceRoot } = get();
      if (!workspaceRoot) return;

      set({ isDetecting: true });
      try {
        const [saved, detected] = await Promise.all([
          invoke<RunConfig[]>("run_list_configs", { workspaceRoot }),
          invoke<RunConfig[]>("run_detect_configs", { workspaceRoot }),
        ]);

        const savedNames = new Set(saved.map((c) => c.name));
        const newDetected = detected.filter((c) => !savedNames.has(c.name));

        set({ configs: saved, detectedConfigs: newDetected, isDetecting: false });
      } catch {
        set({ isDetecting: false });
      }
    },

    saveConfigs: async () => {
      const { workspaceRoot, configs } = get();
      if (!workspaceRoot) return;

      try {
        await invoke("run_save_configs", { workspaceRoot, configs });
      } catch {
        // ignore
      }
    },

    addConfig: (config) => {
      const { configs, saveConfigs } = get();
      if (configs.some((c) => c.name === config.name)) return;
      set({ configs: [...configs, config] });
      void saveConfigs();
    },

    updateConfig: (id, updates) => {
      const { configs, saveConfigs } = get();
      set({
        configs: configs.map((c) => (c.id === id ? { ...c, ...updates } : c)),
      });
      void saveConfigs();
    },

    removeConfig: (id) => {
      const { configs, saveConfigs } = get();
      const removed = configs.find((c) => c.id === id)?.name;
      set({
        configs: configs
          .filter((c) => c.id !== id)
          .map((c) =>
            removed && c.dependsOn?.includes(removed)
              ? { ...c, dependsOn: c.dependsOn.filter((name) => name !== removed) }
              : c,
          ),
      });
      void saveConfigs();
    },

    acceptDetectedConfig: (index) => {
      const { detectedConfigs, configs, saveConfigs } = get();
      const config = detectedConfigs[index];
      if (!config) return;

      set({
        configs: [...configs, { ...config, id: crypto.randomUUID() }],
        detectedConfigs: detectedConfigs.filter((_, i) => i !== index),
      });
      void saveConfigs();
    },

    rejectDetectedConfig: (index) => {
      const { detectedConfigs } = get();
      set({ detectedConfigs: detectedConfigs.filter((_, i) => i !== index) });
    },

    startConfig: async (config, rootPath) => {
      const workspaceRoot = rootPath ?? get().workspaceRoot;
      if (!workspaceRoot) return undefined;

      const port = extractPort(config.command);
      if (port) {
        const inUse = await invoke<boolean>("check_port_in_use", { port });
        if (inUse) {
          const shouldKill = await confirm(
            `Port ${port} is already in use by another process. Kill it and start "${config.name}"?`,
            { title: "Port already in use", kind: "warning" },
          );
          if (!shouldKill) return undefined;
          try {
            await invoke("kill_process_by_port", { port });
          } catch (err) {
            const errorProcess: RunProcess = {
              id: `error-${Date.now()}`,
              rootPath: workspaceRoot,
              configName: config.name,
              command: config.command,
              status: "failed",
              exitCode: null,
              output: [`Failed to free port ${port}: ${String(err)}`],
            };
            set({
              processes: [...get().processes, errorProcess],
              activeProcessId: errorProcess.id,
            });
            return undefined;
          }
        }
      }

      try {
        const processId = await invoke<string>("run_start", {
          workspaceRoot,
          config,
        });

        const newProcess: RunProcess = {
          id: processId,
          rootPath: workspaceRoot,
          configName: config.name,
          command: config.command,
          status: "running",
          exitCode: null,
          output: [],
          startedAt: Date.now(),
        };

        set({
          processes: [...get().processes, newProcess],
          activeProcessId: processId,
        });

        return processId;
      } catch (err) {
        const errorProcess: RunProcess = {
          id: `error-${Date.now()}`,
          rootPath: workspaceRoot,
          configName: config.name,
          command: config.command,
          status: "failed",
          exitCode: null,
          output: [`Failed to start: ${String(err)}`],
        };
        set({
          processes: [...get().processes, errorProcess],
          activeProcessId: errorProcess.id,
        });
        return undefined;
      }
    },

    stopProcess: async (processId) => {
      try {
        await invoke("run_stop", { processId });
      } catch {
        // ignore
      }

      set({
        processes: get().processes.map((p) =>
          p.id === processId ? { ...p, status: "stopped" as RunStatus } : p,
        ),
      });
    },

    restartProcess: async (processId) => {
      const { processes, workspaceRoot, configs } = get();
      const process = processes.find((p) => p.id === processId);
      // Configs of other repositories are not loaded, so only the active repository restarts.
      if (!process || !workspaceRoot || process.rootPath !== workspaceRoot) return;

      const config = configs.find((c) => c.name === process.configName);
      if (!config) return;

      try {
        await invoke("run_stop", { processId });
      } catch {
        // ignore
      }

      set({
        processes: processes.filter((p) => p.id !== processId),
        activeProcessId: get().activeProcessId === processId ? null : get().activeProcessId,
      });

      await get().startConfig(config);
    },

    setActiveProcess: (processId) => set({ activeProcessId: processId }),

    appendOutput: (processId, lines) => {
      set({
        processes: get().processes.map((p) =>
          p.id === processId
            ? {
                ...p,
                output: appendCapped(p.output, lines),
                url: p.url ?? findServerUrl(lines) ?? undefined,
              }
            : p,
        ),
      });
    },

    setProcessStatus: (processId, status, exitCode) => {
      set({
        processes: get().processes.map((p) =>
          p.id === processId
            ? {
                ...p,
                status,
                exitCode,
                // An auto-restart runs again under the same id; its time starts over.
                startedAt:
                  status === "running" && p.status !== "running" ? Date.now() : p.startedAt,
                endedAt: status === "running" ? undefined : Date.now(),
              }
            : p,
        ),
      });
    },

    removeProcess: (processId) => {
      set({
        processes: get().processes.filter((p) => p.id !== processId),
        activeProcessId: get().activeProcessId === processId ? null : get().activeProcessId,
      });
    },
  })),
);

// ─── Event Listeners ─────────────────────────────────────────────────────────

let listenersInitialized = false;

export function initRunConfigListeners() {
  if (listenersInitialized) return;
  listenersInitialized = true;

  // Run output events are broadcast to all windows from the backend; each
  // workspace window appends its own run's events. Floating windows receive
  // the resulting state via cross-window store sync.
  if (!isWorkspaceWindow()) return;

  const queueOutput = createRunOutputBatcher((processId, lines) => {
    useRunConfigStore.getState().appendOutput(processId, lines);
  });

  const lines = createRunLineSplitter();

  void listen<{ process_id: string; data: string }>("run_output", (event) => {
    const { process_id: processId, data } = event.payload;
    for (const line of lines.push(processId, data)) queueOutput(processId, line);
  });

  void listen<{
    process_id: string;
    status: RunStatus;
    exit_code: number | null;
  }>("run_status_changed", (event) => {
    const processId = event.payload.process_id;
    if (event.payload.status !== "running") {
      for (const line of lines.flush(processId)) queueOutput(processId, line);
    }
    useRunConfigStore
      .getState()
      .setProcessStatus(event.payload.process_id, event.payload.status, event.payload.exit_code);
  });
}
