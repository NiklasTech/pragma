import { create } from "zustand";
import { persist } from "zustand/middleware";

import { useLiveServersStore } from "@/features/live-server/store";

import { useBrowserHistoryStore } from "./history";

export interface SavedPage {
  url: string;
  /** The folder whose live server showed the page, so that server can be started again. */
  liveRoot: string | null;
}

interface SavedPagesState {
  byLeaf: Record<string, SavedPage>;
  save: (leafId: string, page: SavedPage) => void;
  forget: (leafId: string) => void;
}

/** The page each browser pane shows, kept across restarts; the way there is not. */
export const useSavedPagesStore = create<SavedPagesState>()(
  persist(
    (set) => ({
      byLeaf: {},
      save: (leafId, page) =>
        set((state) => {
          const before = state.byLeaf[leafId];
          if (before?.url === page.url && before.liveRoot === page.liveRoot) return {};
          return { byLeaf: { ...state.byLeaf, [leafId]: page } };
        }),
      forget: (leafId) =>
        set((state) => {
          if (!(leafId in state.byLeaf)) return {};
          const { [leafId]: _forgotten, ...byLeaf } = state.byLeaf;
          return { byLeaf };
        }),
    }),
    { name: "pragma.browser-pages.v1" },
  ),
);

/** Shows a pane's page of before the restart; a pane that already showed something is left alone. */
export async function restorePage(leafId: string): Promise<void> {
  const page = useSavedPagesStore.getState().byLeaf[leafId];
  const isNew = () => useBrowserHistoryStore.getState().byLeaf[leafId] === undefined;
  if (!page || !isNew()) return;
  let { url } = page;
  if (page.liveRoot !== null) {
    const { servers, start } = useLiveServersStore.getState();
    try {
      const running = servers.find((server) => server.root === page.liveRoot);
      const server = running ?? (await start(page.liveRoot));
      const address = new URL(url);
      // The port can be another one when something else took it meanwhile.
      url = new URL(address.pathname + address.search + address.hash, server.url).href;
    } catch {
      // The folder may be gone; the pane then shows that the page does not answer.
    }
  }
  if (isNew()) useBrowserHistoryStore.getState().navigate(leafId, url);
}
