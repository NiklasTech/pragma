import { create } from "zustand";

export interface BrowserHistory {
  entries: string[];
  index: number;
  /** What the frame was told to load; links inside the page move on without it. */
  frame: { url: string | null; token: number };
}

interface BrowserHistoryState {
  byLeaf: Record<string, BrowserHistory>;
  navigate: (leafId: string, url: string) => void;
  back: (leafId: string) => void;
  forward: (leafId: string) => void;
  reload: (leafId: string) => void;
  /** Notes where the page in the frame went by itself. */
  visit: (leafId: string, url: string, replace: boolean) => void;
  drop: (leafId: string) => void;
}

export const EMPTY_HISTORY: BrowserHistory = {
  entries: [],
  index: -1,
  frame: { url: null, token: 0 },
};

export function currentUrl(history: BrowserHistory | undefined): string | null {
  if (!history) return null;
  return history.entries[history.index] ?? null;
}

/** Loads the current entry in a fresh frame. */
function load(history: BrowserHistory): BrowserHistory {
  return { ...history, frame: { url: currentUrl(history), token: history.frame.token + 1 } };
}

export function pushUrl(history: BrowserHistory, url: string): BrowserHistory {
  if (history.entries[history.index] === url) return load(history);
  const entries = [...history.entries.slice(0, history.index + 1), url];
  return load({ ...history, entries, index: entries.length - 1 });
}

export function stepHistory(history: BrowserHistory, delta: -1 | 1): BrowserHistory {
  const index = history.index + delta;
  if (index < 0 || index >= history.entries.length) return history;
  return load({ ...history, index });
}

export function visitUrl(history: BrowserHistory, url: string, replace: boolean): BrowserHistory {
  const { entries, index } = history;
  if (index < 0 || entries[index] === url) return history;
  // The page's own back and forward land on a neighbor.
  if (entries[index - 1] === url) return { ...history, index: index - 1 };
  if (entries[index + 1] === url) return { ...history, index: index + 1 };
  if (replace) return { ...history, entries: entries.map((item, i) => (i === index ? url : item)) };
  return { ...history, entries: [...entries.slice(0, index + 1), url], index: index + 1 };
}

function update(
  byLeaf: Record<string, BrowserHistory>,
  leafId: string,
  change: (history: BrowserHistory) => BrowserHistory,
): Record<string, BrowserHistory> {
  const history = byLeaf[leafId] ?? EMPTY_HISTORY;
  const next = change(history);
  return next === history ? byLeaf : { ...byLeaf, [leafId]: next };
}

/// Per-pane history in memory; only the page shown outlives the app, see `savedPages.ts`.
export const useBrowserHistoryStore = create<BrowserHistoryState>()((set) => ({
  byLeaf: {},
  navigate: (leafId, url) =>
    set((state) => ({ byLeaf: update(state.byLeaf, leafId, (history) => pushUrl(history, url)) })),
  back: (leafId) =>
    set((state) => ({
      byLeaf: update(state.byLeaf, leafId, (history) => stepHistory(history, -1)),
    })),
  forward: (leafId) =>
    set((state) => ({
      byLeaf: update(state.byLeaf, leafId, (history) => stepHistory(history, 1)),
    })),
  reload: (leafId) =>
    set((state) => ({
      byLeaf: update(state.byLeaf, leafId, (history) =>
        history.index < 0 ? history : load(history),
      ),
    })),
  visit: (leafId, url, replace) =>
    set((state) => ({
      byLeaf: update(state.byLeaf, leafId, (history) => visitUrl(history, url, replace)),
    })),
  drop: (leafId) =>
    set((state) => {
      if (!(leafId in state.byLeaf)) return {};
      const byLeaf = { ...state.byLeaf };
      delete byLeaf[leafId];
      return { byLeaf };
    }),
}));
