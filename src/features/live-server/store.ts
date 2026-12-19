import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";
import { persist } from "zustand/middleware";

import { unlistenQuietly } from "@/shared/lib/unlisten";

/** Mirrors `LiveServerInfo` in `src-tauri/src/modules/preview_server/live.rs`. */
export interface LiveServer {
  root: string;
  port: number;
  url: string;
  spa: boolean;
  networkUrl: string | null;
  networkQr: string | null;
}

/** Kept per folder. Network access is not: it is switched on again each time. */
interface LiveServerPrefs {
  port: number;
  spa: boolean;
}

interface LiveServersState {
  servers: LiveServer[];
  prefs: Record<string, LiveServerPrefs>;
  refresh: () => Promise<void>;
  start: (root: string, options?: { network?: boolean; spa?: boolean }) => Promise<LiveServer>;
  stop: (root: string) => Promise<void>;
}

export const useLiveServersStore = create<LiveServersState>()(
  persist(
    (set, get) => ({
      servers: [],
      prefs: {},
      refresh: async () => {
        set({ servers: await invoke<LiveServer[]>("live_server_list") });
      },
      start: async (root, options = {}) => {
        const running = get().servers.find((server) => server.root === root);
        const prefs = get().prefs[root];
        const server = await invoke<LiveServer>("live_server_start", {
          root,
          port: prefs?.port ?? null,
          network: options.network ?? running?.networkUrl != null,
          spa: options.spa ?? running?.spa ?? prefs?.spa ?? false,
        });
        set((state) => ({
          servers: [...state.servers.filter((item) => item.root !== server.root), server],
          prefs: { ...state.prefs, [root]: { port: server.port, spa: server.spa } },
        }));
        return server;
      },
      stop: async (root) => {
        await invoke("live_server_stop", { root });
        set((state) => ({ servers: state.servers.filter((server) => server.root !== root) }));
      },
    }),
    {
      name: "pragma.live-servers.v1",
      partialize: (state) => ({ prefs: state.prefs }),
    },
  ),
);

/** Keeps the list of running servers in step across windows. */
export function useLiveServerSync(): void {
  useEffect(() => {
    const refresh = () =>
      void useLiveServersStore
        .getState()
        .refresh()
        .catch(() => {});
    refresh();
    const unlisten = listen("live-servers-changed", refresh);
    return () => {
      unlisten.then(unlistenQuietly).catch(() => {});
    };
  }, []);
}
