import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { useTerminalStore } from "./terminal";
import { resolveDefaultTerminalPanelId } from "@/shared/lib/terminal-panels";

export interface DockerContainer {
  id: string;
  names: string[];
  image: string;
  status: string;
  state: string;
  labels: Record<string, string>;
  ports: PublishedPort[];
  /** `healthy`, `unhealthy` or `starting`; null without a health check. */
  health: string | null;
}

/** A container port published on the host. */
export interface PublishedPort {
  host_ip: string;
  host_port: number;
  container_port: number;
  protocol: string;
}

/** A container runtime installed on this machine that Pragma can start. */
export interface InstalledRuntime {
  id: string;
  label: string;
}

export interface RuntimeInfo {
  runtime: string;
  binary_path: string;
  version: string;
  available: boolean;
  daemon_error: string | null;
  /** The runtime that answered, such as "OrbStack" or "context colima". */
  endpoint: string | null;
  compose_available: boolean;
  compose_file: string | null;
  compose_project_name: string | null;
  /** Runtimes that can be started while no engine answers. */
  installed_runtimes: InstalledRuntime[];
}

interface DockerState {
  containers: DockerContainer[];
  runtime: RuntimeInfo | null;
  isLoading: boolean;
  runtimeLoading: boolean;
  actionBusy: string | null;
  error: string | null;
  workspaceRoot: string;
}

interface DockerActions {
  setWorkspaceRoot: (root: string) => void;
  loadContainers: () => Promise<void>;
  loadRuntimeInfo: () => Promise<void>;
  startContainer: (id: string) => Promise<void>;
  stopContainer: (id: string) => Promise<void>;
  restartContainer: (id: string) => Promise<void>;
  composeUp: () => Promise<void>;
  composeUpBuild: () => Promise<void>;
  composeDown: () => Promise<void>;
  composeBuild: () => Promise<void>;
  composeRestart: () => Promise<void>;
  openLogsTab: (container: DockerContainer) => void;
  openExecTab: (container: DockerContainer, shell?: string) => void;
}

const initialState: DockerState = {
  containers: [],
  runtime: null,
  isLoading: false,
  runtimeLoading: false,
  actionBusy: null,
  error: null,
  workspaceRoot: "",
};

function firstName(container: DockerContainer): string {
  return container.names[0] ?? container.id.slice(0, 12);
}

export const useDockerStore = create<DockerState & DockerActions>((set, get) => ({
  ...initialState,

  setWorkspaceRoot: (root) => set({ workspaceRoot: root }),

  loadContainers: async () => {
    set({ isLoading: true });
    try {
      const containers = await invoke<DockerContainer[]>("docker_list_containers");
      set({ containers, isLoading: false });
    } catch (err) {
      set({ error: String(err), isLoading: false });
    }
  },

  loadRuntimeInfo: async () => {
    const { workspaceRoot } = get();
    set({ runtimeLoading: true });
    try {
      const runtime = await invoke<RuntimeInfo>("docker_runtime_info", {
        req: { workspaceRoot: workspaceRoot || null },
      });
      set({ runtime, runtimeLoading: false });
    } catch (err) {
      set({ runtime: null, runtimeLoading: false, error: String(err) });
    }
  },

  startContainer: async (id) => {
    set({ actionBusy: `start-${id}`, error: null });
    try {
      await invoke("docker_start_container", { req: { id } });
      await get().loadContainers();
    } catch (err) {
      set({ error: String(err) });
    } finally {
      set({ actionBusy: null });
    }
  },

  stopContainer: async (id) => {
    set({ actionBusy: `stop-${id}`, error: null });
    try {
      await invoke("docker_stop_container", { req: { id } });
      await get().loadContainers();
    } catch (err) {
      set({ error: String(err) });
    } finally {
      set({ actionBusy: null });
    }
  },

  restartContainer: async (id) => {
    set({ actionBusy: `restart-${id}`, error: null });
    try {
      await invoke("docker_restart_container", { req: { id } });
      await get().loadContainers();
    } catch (err) {
      set({ error: String(err) });
    } finally {
      set({ actionBusy: null });
    }
  },

  composeUp: async () => {
    const { workspaceRoot } = get();
    if (!workspaceRoot) return;
    set({ actionBusy: "compose-up" });
    try {
      await invoke("docker_compose_up", { req: { workspaceRoot } });
      await get().loadContainers();
    } catch (err) {
      set({ error: String(err) });
    } finally {
      set({ actionBusy: null });
    }
  },

  composeUpBuild: async () => {
    const { workspaceRoot } = get();
    if (!workspaceRoot) return;
    set({ actionBusy: "compose-up-build" });
    try {
      await invoke("docker_compose_up_build", { req: { workspaceRoot } });
      await get().loadContainers();
    } catch (err) {
      set({ error: String(err) });
    } finally {
      set({ actionBusy: null });
    }
  },

  composeDown: async () => {
    const { workspaceRoot } = get();
    if (!workspaceRoot) return;
    set({ actionBusy: "compose-down" });
    try {
      await invoke("docker_compose_down", { req: { workspaceRoot } });
      await get().loadContainers();
    } catch (err) {
      set({ error: String(err) });
    } finally {
      set({ actionBusy: null });
    }
  },

  composeBuild: async () => {
    const { workspaceRoot } = get();
    if (!workspaceRoot) return;
    set({ actionBusy: "compose-build" });
    try {
      await invoke("docker_compose_build", { req: { workspaceRoot } });
      await get().loadContainers();
    } catch (err) {
      set({ error: String(err) });
    } finally {
      set({ actionBusy: null });
    }
  },

  composeRestart: async () => {
    const { workspaceRoot } = get();
    if (!workspaceRoot) return;
    set({ actionBusy: "compose-restart" });
    try {
      await invoke("docker_compose_restart", { req: { workspaceRoot } });
      await get().loadContainers();
    } catch (err) {
      set({ error: String(err) });
    } finally {
      set({ actionBusy: null });
    }
  },

  openLogsTab: (container) => {
    useTerminalStore.getState().addSession({
      id: crypto.randomUUID(),
      name: `Logs: ${firstName(container)}`,
      type: "docker-logs",
      command: `docker logs -f --tail 100 ${container.id}`,
      panelId: resolveDefaultTerminalPanelId(),
      isActive: true,
    });
  },

  openExecTab: (container, shell = "/bin/sh") => {
    useTerminalStore.getState().addSession({
      id: crypto.randomUUID(),
      name: `Exec: ${firstName(container)}`,
      type: "docker-exec",
      command: `docker exec -it ${container.id} ${shell}`,
      panelId: resolveDefaultTerminalPanelId(),
      isActive: true,
    });
  },
}));
