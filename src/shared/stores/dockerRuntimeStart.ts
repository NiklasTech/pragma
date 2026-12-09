import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";

import { useDockerStore, type InstalledRuntime, type RuntimeInfo } from "./docker";

const POLL_MS = 2000;
const WAIT_MS = 180_000;

export type RuntimeStartPhase = "starting" | "waiting";

export interface RuntimeStart {
  runtime: InstalledRuntime;
  phase: RuntimeStartPhase;
  startedAt: number;
}

interface RuntimeStartState {
  start: RuntimeStart | null;
  error: string | null;
  startRuntime: (runtime: InstalledRuntime) => Promise<void>;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function engineAnswers(): Promise<boolean> {
  const { workspaceRoot } = useDockerStore.getState();
  const info = await invoke<RuntimeInfo>("docker_runtime_info", {
    req: { workspaceRoot: workspaceRoot || null },
  });
  return info.available;
}

export const useDockerRuntimeStart = create<RuntimeStartState>((set, get) => ({
  start: null,
  error: null,

  startRuntime: async (runtime) => {
    if (get().start) return;
    set({ start: { runtime, phase: "starting", startedAt: Date.now() }, error: null });
    try {
      await invoke("docker_start_runtime", { req: { runtime: runtime.id } });
      set((s) => ({ start: s.start && { ...s.start, phase: "waiting" } }));
      const deadline = Date.now() + WAIT_MS;
      // The starter may return before the engine listens; the view connects once it answers.
      while (!(await engineAnswers())) {
        if (Date.now() > deadline) {
          throw new Error(
            `${runtime.label} started, but its engine did not answer within 3 minutes.`,
          );
        }
        await wait(POLL_MS);
      }
      set({ start: null });
      await useDockerStore.getState().loadRuntimeInfo();
    } catch (err) {
      set({ start: null, error: err instanceof Error ? err.message : String(err) });
    }
  },
}));
