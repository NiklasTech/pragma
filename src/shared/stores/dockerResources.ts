import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";

import { useDockerStore } from "./docker";

export type DockerResourceKind = "container" | "image" | "volume" | "network";

export interface DockerImage {
  id: string;
  /** `repo:tag` names; empty for a dangling image. */
  tags: string[];
  size: number;
  created: number;
  containers: string[];
}

export interface DockerVolume {
  name: string;
  driver: string;
  size: number | null;
  containers: string[];
}

export interface DockerNetwork {
  id: string;
  name: string;
  driver: string;
  scope: string;
  builtin: boolean;
  containers: string[];
}

export interface PruneResult {
  removed: string[];
  space_reclaimed: number;
}

export type DockerListKind = Exclude<DockerResourceKind, "container">;

interface DockerResourcesState {
  images: DockerImage[];
  volumes: DockerVolume[];
  networks: DockerNetwork[];
  loading: DockerListKind | null;
  error: string | null;
  load: (kind: DockerListKind) => Promise<void>;
  remove: (kind: DockerResourceKind, id: string) => Promise<boolean>;
  prune: (kind: DockerResourceKind) => Promise<PruneResult | null>;
  clearError: () => void;
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export const useDockerResources = create<DockerResourcesState>((set, get) => {
  const refresh = async (kind: DockerResourceKind) => {
    if (kind === "container") await useDockerStore.getState().loadContainers();
    else await get().load(kind);
  };

  return {
    images: [],
    volumes: [],
    networks: [],
    loading: null,
    error: null,

    load: async (kind) => {
      set({ loading: kind });
      try {
        if (kind === "image") set({ images: await invoke<DockerImage[]>("docker_list_images") });
        else if (kind === "volume")
          set({ volumes: await invoke<DockerVolume[]>("docker_list_volumes") });
        else set({ networks: await invoke<DockerNetwork[]>("docker_list_networks") });
        set({ loading: null, error: null });
      } catch (err) {
        set({ loading: null, error: message(err) });
      }
    },

    remove: async (kind, id) => {
      try {
        await invoke("docker_remove_resource", { req: { kind, id } });
        await refresh(kind);
        return true;
      } catch (err) {
        set({ error: message(err) });
        return false;
      }
    },

    prune: async (kind) => {
      try {
        const result = await invoke<PruneResult>("docker_prune", { req: { kind } });
        await refresh(kind);
        return result;
      } catch (err) {
        set({ error: message(err) });
        return null;
      }
    },

    clearError: () => set({ error: null }),
  };
});
