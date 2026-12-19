import {
  presetPaneCount,
  type PresetNode,
  type PresetPane,
  type PresetSplit,
} from "./layoutPresets";
import { distributeSizes, MAX_PANES } from "./operations";

/** The way to a node: the child's position at every split, from the outside in. */
export type NodePath = readonly number[];

export interface Edited {
  layout: PresetNode;
  /** The pane to select afterwards. */
  path: NodePath;
}

export function nodeAt(layout: PresetNode, path: NodePath): PresetNode | null {
  let node: PresetNode | undefined = layout;
  for (const index of path) node = node?.type === "split" ? node.children[index] : undefined;
  return node ?? null;
}

function replaceAt(layout: PresetNode, path: NodePath, next: PresetNode): PresetNode {
  if (path.length === 0) return next;
  if (layout.type !== "split") return layout;
  const [index, ...rest] = path;
  return {
    ...layout,
    children: layout.children.map((child, i) =>
      i === index ? replaceAt(child, rest, next) : child,
    ),
  };
}

function parentOf(layout: PresetNode, path: NodePath): PresetSplit | null {
  const parent = path.length > 0 ? nodeAt(layout, path.slice(0, -1)) : null;
  return parent?.type === "split" ? parent : null;
}

export function setPane(layout: PresetNode, path: NodePath, pane: PresetPane): PresetNode {
  return nodeAt(layout, path)?.type === "pane" ? replaceAt(layout, path, pane) : layout;
}

export function setSizes(layout: PresetNode, path: NodePath, sizes: number[]): PresetNode {
  const split = nodeAt(layout, path);
  if (split?.type !== "split" || split.children.length !== sizes.length) return layout;
  return replaceAt(layout, path, { ...split, sizes });
}

/** Puts another pane of the same kind to the right of a pane or below it. */
export function splitPane(
  layout: PresetNode,
  path: NodePath,
  direction: PresetSplit["direction"],
): Edited {
  const pane = nodeAt(layout, path);
  if (pane?.type !== "pane" || presetPaneCount(layout) >= MAX_PANES) return { layout, path };
  const parent = parentOf(layout, path);
  if (parent?.direction !== direction) {
    const split: PresetSplit = {
      type: "split",
      direction,
      sizes: distributeSizes(2),
      children: [pane, { ...pane }],
    };
    return { layout: replaceAt(layout, path, split), path: [...path, 1] };
  }
  // The new pane shares the place of the one it came from; its neighbors keep theirs.
  const index = path[path.length - 1];
  const half = parent.sizes[index] / 2;
  const children = [...parent.children];
  children.splice(index + 1, 0, { ...pane });
  const sizes = [...parent.sizes];
  sizes.splice(index, 1, half, half);
  const parentPath = path.slice(0, -1);
  return {
    layout: replaceAt(layout, parentPath, { ...parent, children, sizes }),
    path: [...parentPath, index + 1],
  };
}

/** Removes a pane; its neighbors take the room. The last pane stays. */
export function removePane(layout: PresetNode, path: NodePath): Edited {
  const parent = parentOf(layout, path);
  if (!parent) return { layout, path };
  const index = path[path.length - 1];
  const parentPath = path.slice(0, -1);
  const children = parent.children.filter((_, i) => i !== index);
  if (children.length === 1) {
    return {
      layout: replaceAt(layout, parentPath, children[0]),
      path: firstPane(children[0], parentPath),
    };
  }
  const left = parent.sizes.filter((_, i) => i !== index);
  const total = left.reduce((sum, size) => sum + size, 0);
  const next = { ...parent, children, sizes: left.map((size) => (size / total) * 100) };
  const neighbor = Math.min(index, children.length - 1);
  return {
    layout: replaceAt(layout, parentPath, next),
    path: firstPane(children[neighbor], [...parentPath, neighbor]),
  };
}

function firstPane(node: PresetNode, path: NodePath): NodePath {
  return node.type === "pane" ? path : firstPane(node.children[0], [...path, 0]);
}

/** How many equal panes can stand where this one is, itself included. */
export function roomFor(layout: PresetNode): number {
  return MAX_PANES - presetPaneCount(layout) + 1;
}

/** Puts `count` panes of the same kind where one was, across the split that holds it. */
export function repeatPane(layout: PresetNode, path: NodePath, count: number): Edited {
  const pane = nodeAt(layout, path);
  if (pane?.type !== "pane" || count < 2 || count > roomFor(layout)) return { layout, path };
  const direction = parentOf(layout, path)?.direction === "horizontal" ? "vertical" : "horizontal";
  const split: PresetSplit = {
    type: "split",
    direction,
    sizes: distributeSizes(count),
    children: Array.from({ length: count }, () => ({ ...pane })),
  };
  return { layout: replaceAt(layout, path, split), path: [...path, 0] };
}

export function panesOf(layout: PresetNode): PresetPane[] {
  return layout.type === "pane" ? [layout] : layout.children.flatMap(panesOf);
}

const SHELL: PresetPane = { type: "pane", start: "shell" };
const LIVE: PresetPane = { type: "pane", start: "live", path: "" };

function row(sizes: number[], ...children: PresetNode[]): PresetSplit {
  return { type: "split", direction: "horizontal", sizes, children };
}

function column(...children: PresetNode[]): PresetSplit {
  return {
    type: "split",
    direction: "vertical",
    sizes: distributeSizes(children.length),
    children,
  };
}

export interface StarterLayout {
  name: string;
  layout: PresetNode;
}

/** Layouts to begin with; `agent` is what the user's agent panes run. */
export function starterLayouts(agent: PresetPane): StarterLayout[] {
  return [
    {
      name: "2 terminals, 3 agents",
      layout: row([40, 60], column(SHELL, SHELL), column(agent, agent, agent)),
    },
    { name: "Agent and live server", layout: row([50, 50], agent, LIVE) },
    { name: "Agent, terminal, live server", layout: row([50, 50], column(agent, SHELL), LIVE) },
    { name: "4 terminals", layout: row([50, 50], column(SHELL, SHELL), column(SHELL, SHELL)) },
  ];
}
