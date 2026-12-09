import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";

import { useDockerStore, type DockerContainer } from "./docker";

export interface ContainerStats {
  id: string;
  cpu_percent: number;
  memory_used: number;
  memory_limit: number;
}

export type ComposeServiceAction = "up" | "restart" | "down";

/** The container a sheet shows, by id with the name it is known by. */
export interface ContainerRef {
  id: string;
  name: string;
}

interface DockerDetailsState {
  stats: Record<string, ContainerStats>;
  services: string[];
  /** The services a compose action runs for right now. */
  serviceBusy: Record<string, ComposeServiceAction>;
  error: string | null;
  logs: ContainerRef | null;
  details: ContainerRef | null;
  loadStats: (containers: readonly DockerContainer[]) => Promise<void>;
  loadServices: () => Promise<void>;
  runService: (service: string, action: ComposeServiceAction) => Promise<void>;
  showLogs: (container: ContainerRef | null) => void;
  showDetails: (container: ContainerRef | null) => void;
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function containerRef(container: DockerContainer): ContainerRef {
  return { id: container.id, name: container.names[0] ?? container.id.slice(0, 12) };
}

export const useDockerDetails = create<DockerDetailsState>((set, get) => ({
  stats: {},
  services: [],
  serviceBusy: {},
  error: null,
  logs: null,
  details: null,

  loadStats: async (containers) => {
    const ids = containers.filter((c) => c.state.toLowerCase() === "running").map((c) => c.id);
    if (ids.length === 0) {
      set({ stats: {} });
      return;
    }
    try {
      const list = await invoke<ContainerStats[]>("docker_container_stats", {
        req: { ids: ids.slice(0, 50) },
      });
      set({ stats: Object.fromEntries(list.map((item) => [item.id, item])) });
    } catch (err) {
      set({ error: message(err) });
    }
  },

  loadServices: async () => {
    const { workspaceRoot } = useDockerStore.getState();
    if (!workspaceRoot) {
      set({ services: [] });
      return;
    }
    try {
      const services = await invoke<string[]>("docker_compose_services", {
        req: { workspaceRoot },
      });
      set({ services });
    } catch (err) {
      set({ services: [], error: message(err) });
    }
  },

  runService: async (service, action) => {
    const { workspaceRoot } = useDockerStore.getState();
    if (!workspaceRoot || get().serviceBusy[service]) return;
    set((s) => ({ serviceBusy: { ...s.serviceBusy, [service]: action }, error: null }));
    try {
      await invoke("docker_compose_service", { req: { workspaceRoot, service, action } });
      await useDockerStore.getState().loadContainers();
    } catch (err) {
      set({ error: message(err) });
    } finally {
      set((s) => {
        const { [service]: _done, ...rest } = s.serviceBusy;
        return { serviceBusy: rest };
      });
    }
  },

  showLogs: (container) => set({ logs: container }),
  showDetails: (container) => set({ details: container }),
}));
