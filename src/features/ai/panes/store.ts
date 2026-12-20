import { createContext, useContext } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";

import { useOpenRepositoriesStore } from "@/shared/stores/openRepositories";
import { activeTabIdFor, firstTabId } from "@/shared/stores/spaces/model";

import { useBrowserHistoryStore } from "../browser/history";
import { useSavedPagesStore } from "../browser/savedPages";
import {
  assignLeafSession,
  countLeaves,
  createLeaf,
  evenOutSizes,
  findLeaf,
  findLeafBySession,
  firstLeaf,
  replaceLeaf,
  MAX_PANES,
  updateSplitSizes,
  type Leaf,
  type PaneRoot,
} from "./operations";
import { showAgentsTabFor } from "./agentsTabFor";
import { dockLeaf, type PaneDropZone } from "./dropZone";
import { autoLayout, collectLeaves, swapLeaves } from "./layout";
import {
  nextSplitDirection,
  removeLeaf,
  splitBeside,
  swapInPlace,
  type SplitDirection,
} from "./split";
import { animatePaneExit, animatePanes } from "./transition";

export const AGENTS_PANES_STORAGE_KEY = "pragma.agents.panes.v1";

export type PanePreset = "focus" | "pair" | "grid";

const PRESET_SIZES: Record<PanePreset, number> = { focus: 1, pair: 2, grid: 4 };

export interface PaneTreeEntry {
  root: PaneRoot;
  focusedLeafId: string | null;
  focusOrder: string[];
  /** Set once the tab was split by hand; from then on its splits stay as they are. */
  manual?: boolean;
}

interface AgentsPanesState {
  trees: Record<string, PaneTreeEntry>;
  /** Shows a session in the folder's tab; `sessionRoot` names its repository when it is another. */
  openSession: (rootPath: string, sessionId: string, sessionRoot?: string) => void;
  assignSession: (
    rootPath: string,
    leafId: string,
    sessionId: string,
    sessionRoot?: string,
  ) => void;
  focusLeaf: (rootPath: string, leafId: string) => void;
  /** Shows exactly these sessions; `treeKey` names the tab, else the folder's active tab. */
  replaceLayout: (rootPath: string, sessionIds: string[], treeKey?: string) => void;
  /** Resolves once the pane is gone, after its exit animation. */
  closeLeaf: (rootPath: string, leafId: string) => Promise<void>;
  addPane: (rootPath: string, leaf: Leaf, focus: boolean) => void;
  /** Points a preview pane at another file. */
  setPreviewPath: (rootPath: string, leafId: string, path: string) => void;
  swapPanes: (rootPath: string, sourceLeafId: string, targetLeafId: string) => void;
  /** Moves a pane to an edge of another pane and splits it there. */
  dockPane: (
    rootPath: string,
    sourceLeafId: string,
    targetLeafId: string,
    zone: Exclude<PaneDropZone, "center">,
  ) => void;
  /** Opens an empty pane beside a pane: "horizontal" to its right, "vertical" below it. */
  splitPane: (rootPath: string, leafId: string, direction: SplitDirection) => void;
  applyPreset: (rootPath: string, preset: PanePreset, sessionIds: string[]) => void;
  /**
   * Drops panes whose session is gone. `sessionIds` are the folder's own; `keepForeign` decides
   * about panes of other repositories.
   */
  syncSessions: (
    rootPath: string,
    sessionIds: string[],
    keepForeign?: (sessionRoot: string, sessionId: string) => boolean,
  ) => void;
  setSplitSizes: (rootPath: string, splitId: string, sizes: number[]) => void;
  /** Gives a tab a ready-made layout, such as an opened layout preset. */
  placeLayout: (treeKey: string, root: PaneRoot) => void;
  /** Makes the panes of each row and column of a tab the same size. */
  evenOutPanes: (treeKey: string) => void;
  /** Moves a pane with its session from one tab to another; false when the other tab is full. */
  movePane: (fromTab: string, leafId: string, toTab: string) => boolean;
  /** Forgets the layout of a closed tab; stopping its sessions is up to the caller. */
  removeTree: (treeKey: string) => void;
}

const EMPTY_ENTRY: PaneTreeEntry = { root: null, focusedLeafId: null, focusOrder: [] };

/** Pane layouts belong to the active tab of the folder's space. */
export function paneTreeKey(rootPath: string): string {
  return activeTabIdFor(useOpenRepositoriesStore.getState().spaces, rootPath);
}

/** The agents tab a hidden agents view keeps showing while the code tab is in front. */
export const KeptAgentsTab = createContext<{ rootPath: string; tabId: string } | null>(null);

/** The pane layout key of a folder; changes when its space switches tabs. */
export function usePaneTreeKey(rootPath: string): string {
  const kept = useContext(KeptAgentsTab);
  const active = useOpenRepositoriesStore((state) => activeTabIdFor(state.spaces, rootPath));
  return kept?.rootPath === rootPath ? kept.tabId : active;
}

function getEntry(trees: Record<string, PaneTreeEntry>, rootPath: string): PaneTreeEntry {
  return trees[paneTreeKey(rootPath)] ?? EMPTY_ENTRY;
}

function setEntry(
  trees: Record<string, PaneTreeEntry>,
  rootPath: string,
  entry: PaneTreeEntry,
): Record<string, PaneTreeEntry> {
  return { ...trees, [paneTreeKey(rootPath)]: entry };
}

/** Adds a pane: into the automatic grid, or beside the focused pane once the tab was split. */
function placeLeaf(entry: PaneTreeEntry, leaf: Leaf): PaneRoot {
  if (!entry.manual) return autoLayout([...collectLeaves(entry.root), leaf], entry.root);
  const leaves = collectLeaves(entry.root);
  const target = entry.focusedLeafId ?? leaves[leaves.length - 1]?.id;
  if (!target) return autoLayout([leaf]);
  return splitBeside(entry.root, target, leaf, nextSplitDirection(entry.root, target));
}

function withoutLeaves(entry: PaneTreeEntry, leafIds: string[]): PaneRoot {
  if (!entry.manual) {
    return autoLayout(
      collectLeaves(entry.root).filter((leaf) => !leafIds.includes(leaf.id)),
      entry.root,
    );
  }
  return leafIds.reduce<PaneRoot>((root, leafId) => removeLeaf(root, leafId), entry.root);
}

/** The repository to note on a pane: only one that differs from the tab's own. */
function foreignRoot(rootPath: string, sessionRoot: string | undefined): string | undefined {
  return sessionRoot === rootPath ? undefined : sessionRoot;
}

function promoteFocusOrder(focusOrder: string[], sessionId: string): string[] {
  if (focusOrder[0] === sessionId) return focusOrder;
  return [sessionId, ...focusOrder.filter((id) => id !== sessionId)];
}

function orderedSessions(focusOrder: string[], sessionIds: string[]): string[] {
  const known = focusOrder.filter((id) => sessionIds.includes(id));
  const rest = sessionIds.filter((id) => !known.includes(id));
  return [...known, ...rest];
}

/** Stored layouts of earlier versions, moved to the current shape. */
export function migratePaneTrees(
  persisted: unknown,
  version: number,
): { trees: Record<string, PaneTreeEntry> } {
  const trees = (persisted as { trees?: Record<string, PaneTreeEntry> } | null)?.trees ?? {};
  const migrated: Record<string, PaneTreeEntry> = {};
  for (const [key, entry] of Object.entries(trees)) {
    // Version 0 stored free splits and tab groups; every pane now sits in the automatic grid.
    const layout = version < 1 ? { ...entry, root: autoLayout(collectLeaves(entry.root)) } : entry;
    // Up to version 1 layouts were keyed by folder; they move to the folder's first tab.
    migrated[version < 2 ? firstTabId(key) : key] = layout;
  }
  return { trees: migrated };
}

export const useAgentsPanesStore = create<AgentsPanesState>()(
  persist(
    (set, get) => ({
      trees: {},

      openSession: (rootPath, sessionId, sessionRoot) => {
        showAgentsTabFor(rootPath);
        const opens = !findLeafBySession(getEntry(get().trees, rootPath).root, sessionId);
        const update = () =>
          set((state) => {
            const entry = getEntry(state.trees, rootPath);
            const existing = findLeafBySession(entry.root, sessionId);
            if (!existing && countLeaves(entry.root) >= MAX_PANES) return {};

            const leaf =
              existing ?? createLeaf(sessionId, undefined, foreignRoot(rootPath, sessionRoot));
            return {
              trees: setEntry(state.trees, rootPath, {
                ...entry,
                root: existing ? entry.root : placeLeaf(entry, leaf),
                focusedLeafId: leaf.id,
                focusOrder: promoteFocusOrder(entry.focusOrder, sessionId),
              }),
            };
          });
        if (opens) animatePanes(update);
        else update();
      },

      assignSession: (rootPath, leafId, sessionId, sessionRoot) => {
        showAgentsTabFor(rootPath);
        set((state) => {
          const entry = getEntry(state.trees, rootPath);
          const root = assignLeafSession(
            entry.root,
            leafId,
            sessionId,
            foreignRoot(rootPath, sessionRoot),
          );
          if (root === entry.root) return {};
          return {
            trees: setEntry(state.trees, rootPath, {
              ...entry,
              root,
              focusedLeafId: leafId,
              focusOrder: promoteFocusOrder(entry.focusOrder, sessionId),
            }),
          };
        });
      },

      focusLeaf: (rootPath, leafId) =>
        set((state) => {
          const entry = getEntry(state.trees, rootPath);
          const leaf = findLeaf(entry.root, leafId);
          if (!leaf) return {};
          const focusOrder = leaf.sessionId
            ? promoteFocusOrder(entry.focusOrder, leaf.sessionId)
            : entry.focusOrder;
          if (leafId === entry.focusedLeafId && focusOrder === entry.focusOrder) return {};
          return {
            trees: setEntry(state.trees, rootPath, { ...entry, focusedLeafId: leafId, focusOrder }),
          };
        }),

      replaceLayout: (rootPath, sessionIds, treeKey) => {
        if (!treeKey) showAgentsTabFor(rootPath);
        const key = treeKey ?? paneTreeKey(rootPath);
        animatePanes(() =>
          set((state) => {
            const entry = state.trees[key] ?? EMPTY_ENTRY;
            const root = autoLayout(sessionIds.map((sessionId) => createLeaf(sessionId)));
            return {
              trees: {
                ...state.trees,
                [key]: {
                  root,
                  focusedLeafId: firstLeaf(root)?.id ?? null,
                  focusOrder: [
                    ...sessionIds,
                    ...entry.focusOrder.filter((id) => !sessionIds.includes(id)),
                  ],
                },
              },
            };
          }),
        );
      },

      closeLeaf: (rootPath, leafId) => {
        useBrowserHistoryStore.getState().drop(leafId);
        useSavedPagesStore.getState().forget(leafId);
        return new Promise<void>((resolve) =>
          animatePaneExit(leafId, () => {
            set((state) => {
              const entry = getEntry(state.trees, rootPath);
              const leaves = collectLeaves(entry.root);
              const index = leaves.findIndex((leaf) => leaf.id === leafId);
              if (index === -1) return {};

              const remaining = leaves.filter((leaf) => leaf.id !== leafId);
              const focusedLeafId =
                entry.focusedLeafId === leafId
                  ? (remaining[Math.min(index, remaining.length - 1)]?.id ?? null)
                  : entry.focusedLeafId;
              return {
                trees: setEntry(state.trees, rootPath, {
                  ...entry,
                  root: withoutLeaves(entry, [leafId]),
                  focusedLeafId,
                }),
              };
            });
            resolve();
          }),
        );
      },

      addPane: (rootPath, leaf, focus) =>
        animatePanes(() =>
          set((state) => {
            const entry = getEntry(state.trees, rootPath);
            if (countLeaves(entry.root) >= MAX_PANES) return {};
            return {
              trees: setEntry(state.trees, rootPath, {
                ...entry,
                root: placeLeaf(entry, leaf),
                focusedLeafId: focus || !entry.focusedLeafId ? leaf.id : entry.focusedLeafId,
              }),
            };
          }),
        ),

      setPreviewPath: (rootPath, leafId, path) =>
        set((state) => {
          const entry = getEntry(state.trees, rootPath);
          const leaf = findLeaf(entry.root, leafId);
          if (!leaf?.preview || leaf.preview === path) return {};
          return {
            trees: setEntry(state.trees, rootPath, {
              ...entry,
              root: replaceLeaf(entry.root, leafId, { ...leaf, preview: path }),
            }),
          };
        }),

      swapPanes: (rootPath, sourceLeafId, targetLeafId) =>
        animatePanes(() =>
          set((state) => {
            const entry = getEntry(state.trees, rootPath);
            const root = entry.manual
              ? swapInPlace(entry.root, sourceLeafId, targetLeafId)
              : swapLeaves(entry.root, sourceLeafId, targetLeafId);
            if (root === entry.root) return {};
            return {
              trees: setEntry(state.trees, rootPath, {
                ...entry,
                root,
                focusedLeafId: sourceLeafId,
              }),
            };
          }),
        ),

      dockPane: (rootPath, sourceLeafId, targetLeafId, zone) =>
        animatePanes(() =>
          set((state) => {
            const entry = getEntry(state.trees, rootPath);
            const root = dockLeaf(entry.root, sourceLeafId, targetLeafId, zone);
            if (root === entry.root) return {};
            return {
              trees: setEntry(state.trees, rootPath, {
                ...entry,
                root,
                focusedLeafId: sourceLeafId,
                manual: true,
              }),
            };
          }),
        ),

      splitPane: (rootPath, leafId, direction) => {
        const entry = getEntry(get().trees, rootPath);
        if (!findLeaf(entry.root, leafId) || countLeaves(entry.root) >= MAX_PANES) return;
        const leaf = createLeaf(null);
        animatePanes(
          () =>
            set((state) => {
              const current = getEntry(state.trees, rootPath);
              return {
                trees: setEntry(state.trees, rootPath, {
                  ...current,
                  root: splitBeside(current.root, leafId, leaf, direction),
                  focusedLeafId: leaf.id,
                  manual: true,
                }),
              };
            }),
          { leafId: leaf.id, from: direction === "horizontal" ? "left" : "top" },
        );
      },

      applyPreset: (rootPath, preset, sessionIds) =>
        animatePanes(() =>
          set((state) => {
            const entry = getEntry(state.trees, rootPath);
            const ordered = orderedSessions(entry.focusOrder, sessionIds);
            const leaves = Array.from({ length: PRESET_SIZES[preset] }, (_, index) =>
              createLeaf(ordered[index] ?? null),
            );
            const root = autoLayout(leaves);
            return {
              trees: setEntry(state.trees, rootPath, {
                root,
                focusedLeafId: firstLeaf(root)?.id ?? null,
                focusOrder: ordered,
              }),
            };
          }),
        ),

      syncSessions: (rootPath, sessionIds, keepForeign = () => false) =>
        set((state) => {
          const entry = getEntry(state.trees, rootPath);
          const leaves = collectLeaves(entry.root);
          const kept = leaves.filter(
            (leaf) =>
              leaf.sessionId === null ||
              (leaf.rootPath
                ? keepForeign(leaf.rootPath, leaf.sessionId)
                : sessionIds.includes(leaf.sessionId)),
          );
          const known = new Set([...sessionIds, ...kept.map((leaf) => leaf.sessionId)]);
          const focusOrder = entry.focusOrder.filter((id) => known.has(id));
          if (kept.length === leaves.length && focusOrder.length === entry.focusOrder.length) {
            return {};
          }

          const dropped = leaves.filter((leaf) => !kept.includes(leaf)).map((leaf) => leaf.id);
          const root = dropped.length === 0 ? entry.root : withoutLeaves(entry, dropped);
          const focusedLeafId =
            entry.focusedLeafId && findLeaf(root, entry.focusedLeafId)
              ? entry.focusedLeafId
              : (firstLeaf(root)?.id ?? null);
          return {
            trees: setEntry(state.trees, rootPath, { ...entry, root, focusedLeafId, focusOrder }),
          };
        }),

      placeLayout: (treeKey, root) =>
        set((state) => ({
          trees: {
            ...state.trees,
            [treeKey]: {
              root,
              focusedLeafId: firstLeaf(root)?.id ?? null,
              focusOrder: [],
              manual: true,
            },
          },
        })),

      evenOutPanes: (treeKey) =>
        set((state) => {
          const entry = state.trees[treeKey];
          if (!entry?.root) return {};
          return {
            trees: { ...state.trees, [treeKey]: { ...entry, root: evenOutSizes(entry.root) } },
          };
        }),

      movePane: (fromTab, leafId, toTab) => {
        const state = get();
        const from = state.trees[fromTab];
        const leaf = from ? collectLeaves(from.root).find((item) => item.id === leafId) : undefined;
        const to = state.trees[toTab] ?? EMPTY_ENTRY;
        if (!from || !leaf || fromTab === toTab || countLeaves(to.root) >= MAX_PANES) return false;
        const rest = withoutLeaves(from, [leafId]);
        set({
          trees: {
            ...state.trees,
            [fromTab]: {
              ...from,
              root: rest,
              focusedLeafId:
                from.focusedLeafId === leafId ? (firstLeaf(rest)?.id ?? null) : from.focusedLeafId,
            },
            [toTab]: { ...to, root: placeLeaf(to, leaf), focusedLeafId: leaf.id },
          },
        });
        return true;
      },

      removeTree: (treeKey) =>
        set((state) => {
          if (!(treeKey in state.trees)) return {};
          const { [treeKey]: _removed, ...trees } = state.trees;
          return { trees };
        }),

      setSplitSizes: (rootPath, splitId, sizes) =>
        set((state) => {
          const entry = getEntry(state.trees, rootPath);
          const root = updateSplitSizes(entry.root, splitId, sizes);
          if (root === entry.root) return {};
          return {
            trees: setEntry(state.trees, rootPath, { ...entry, root }),
          };
        }),
    }),
    {
      name: AGENTS_PANES_STORAGE_KEY,
      version: 2,
      partialize: (state) => ({ trees: state.trees }),
      migrate: migratePaneTrees,
    },
  ),
);

// Selectors take a pane layout key from `paneTreeKey` or `usePaneTreeKey`, not a folder.
export function selectEntry(state: AgentsPanesState, treeKey: string): PaneTreeEntry | undefined {
  return state.trees[treeKey];
}

export function selectRoot(state: AgentsPanesState, treeKey: string): PaneRoot {
  return state.trees[treeKey]?.root ?? null;
}

export function selectFocusedLeafId(state: AgentsPanesState, treeKey: string): string | null {
  return state.trees[treeKey]?.focusedLeafId ?? null;
}

export function selectFocusedSessionId(state: AgentsPanesState, treeKey: string): string | null {
  const entry = state.trees[treeKey];
  if (!entry || !entry.focusedLeafId) return null;
  return findLeaf(entry.root, entry.focusedLeafId)?.sessionId ?? null;
}

export function selectLeafCount(state: AgentsPanesState, treeKey: string): number {
  return countLeaves(state.trees[treeKey]?.root ?? null);
}
