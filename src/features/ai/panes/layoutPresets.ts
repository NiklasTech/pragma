import { create } from "zustand";
import { persist } from "zustand/middleware";

import type { ChatSession } from "@/shared/stores/ai";

import { sessionCliProvider } from "../subscription/summary";
import { SHELL_PROVIDER_ID, SHELL_TITLE } from "../terminal/shell";
import {
  countLeaves,
  createBrowserLeaf,
  createLeaf,
  createSplit,
  createTabs,
  MAX_PANES,
  type Leaf,
  type PaneNode,
  type PaneRoot,
} from "./operations";

export const LAYOUT_PRESETS_STORAGE_KEY = "pragma.agents.layouts.v1";

interface SessionPane {
  type: "pane";
  /** The pane's title; without one it is named after what runs in it. */
  name?: string;
  /** Another repository than the one the layout is opened in. */
  rootPath?: string;
}

export interface ShellPane extends SessionPane {
  start: "shell";
  /** Typed into the shell once it is ready. */
  command?: string;
}

export interface CliPane extends SessionPane {
  start: "cli";
  cliProviderId: string;
  cliAccountDir?: string;
  view?: "chat";
}

/** A page on the live server or a file preview; the path is relative to the repository. */
export interface FilePane {
  type: "pane";
  start: "live" | "preview";
  path: string;
  rootPath?: string;
}

/** What a pane of a saved layout starts. */
export type PresetPane =
  | { type: "pane"; start: "empty" }
  | ShellPane
  | CliPane
  | FilePane
  | { type: "pane"; start: "browser"; url: string };

export interface PresetSplit {
  type: "split";
  direction: "horizontal" | "vertical";
  sizes: number[];
  children: PresetNode[];
}

export type PresetNode = PresetPane | PresetSplit;

export interface LayoutPreset {
  id: string;
  name: string;
  layout: PresetNode;
}

function paneFor(
  leaf: Leaf | undefined,
  sessions: readonly ChatSession[],
  surfaceOf: SurfaceOf,
): PresetPane {
  const surface = leaf && surfaceOf(leaf);
  if (surface) return surface;
  const session = leaf?.sessionId ? sessions.find((item) => item.id === leaf.sessionId) : undefined;
  const cliProviderId = session ? sessionCliProvider(session) : null;
  if (!session || !cliProviderId) return { type: "pane", start: "empty" };
  const elsewhere = leaf?.rootPath ? { rootPath: leaf.rootPath } : {};
  if (cliProviderId === SHELL_PROVIDER_ID) {
    const name = session.title && session.title !== SHELL_TITLE ? { name: session.title } : {};
    return { type: "pane", start: "shell", ...name, ...elsewhere };
  }
  return {
    type: "pane",
    start: "cli",
    cliProviderId,
    ...elsewhere,
    ...(session.cliAccountDir ? { cliAccountDir: session.cliAccountDir } : {}),
    ...(session.kind === "terminal" ? {} : { view: "chat" as const }),
  };
}

/** Describes a browser or preview pane, which no session tells about; null for other panes. */
export type SurfaceOf = (leaf: Leaf) => PresetPane | null;

/** The shape of a tab and what runs in each pane; conversations themselves are not kept. */
export function captureLayout(
  root: PaneRoot,
  sessions: readonly ChatSession[],
  surfaceOf: SurfaceOf = () => null,
): PresetNode | null {
  if (!root) return null;
  if (root.type === "tabs") {
    const active = root.children.find((leaf) => leaf.id === root.activeLeafId) ?? root.children[0];
    return paneFor(active, sessions, surfaceOf);
  }
  const children = root.children
    .map((child) => captureLayout(child, sessions, surfaceOf))
    .filter((child): child is PresetNode => child !== null);
  return { type: "split", direction: root.direction, sizes: [...root.sizes], children };
}

export function presetPaneCount(node: PresetNode): number {
  return node.type === "pane"
    ? 1
    : node.children.reduce((total, child) => total + presetPaneCount(child), 0);
}

/** How many panes of the layout start a coding CLI, and how many a shell. */
export function presetStartCounts(node: PresetNode): { agents: number; shells: number } {
  if (node.type === "pane") {
    return { agents: node.start === "cli" ? 1 : 0, shells: node.start === "shell" ? 1 : 0 };
  }
  return node.children.map(presetStartCounts).reduce(
    (total, count) => ({
      agents: total.agents + count.agents,
      shells: total.shells + count.shells,
    }),
    { agents: 0, shells: 0 },
  );
}

function leafFor(pane: PresetPane): Leaf {
  return pane.start === "live" || pane.start === "browser" ? createBrowserLeaf() : createLeaf(null);
}

/** Builds panes in the shape of a preset; returns the tree and each leaf's start. */
export function buildLayout(node: PresetNode): {
  root: PaneNode;
  starts: Array<{ leafId: string; pane: PresetPane }>;
} {
  const starts: Array<{ leafId: string; pane: PresetPane }> = [];
  const build = (current: PresetNode): PaneNode => {
    if (current.type === "pane") {
      const leaf = leafFor(current);
      starts.push({ leafId: leaf.id, pane: current });
      return createTabs([leaf], leaf.id, `group-${leaf.id}`);
    }
    return createSplit(current.direction, current.children.map(build), current.sizes);
  };
  const root = build(node);
  return { root, starts: countLeaves(root) <= MAX_PANES ? starts : starts.slice(0, MAX_PANES) };
}

interface LayoutPresetsState {
  presets: LayoutPreset[];
  save: (name: string, layout: PresetNode) => string;
  update: (id: string, name: string, layout: PresetNode) => void;
  remove: (id: string) => void;
}

export const useLayoutPresetsStore = create<LayoutPresetsState>()(
  persist(
    (set) => ({
      presets: [],
      save: (name, layout) => {
        const id = crypto.randomUUID();
        set((state) => ({ presets: [...state.presets, { id, name: name.trim(), layout }] }));
        return id;
      },
      update: (id, name, layout) =>
        set((state) => ({
          presets: state.presets.map((preset) =>
            preset.id === id ? { ...preset, name: name.trim(), layout } : preset,
          ),
        })),
      remove: (id) =>
        set((state) => ({ presets: state.presets.filter((preset) => preset.id !== id) })),
    }),
    { name: LAYOUT_PRESETS_STORAGE_KEY, version: 1 },
  ),
);
