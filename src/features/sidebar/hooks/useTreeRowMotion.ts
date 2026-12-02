import { useState } from "react";
import type { VisibleFileNode } from "@/shared/stores/fileExplorer";

export interface TreeRowMotion {
  /** Rows slide to their new place when a folder opens or closes. */
  slide: boolean;
  /** Rows a folder just revealed fade in; rows reached by scrolling do not. */
  isRevealed: (path: string) => boolean;
}

const STILL: TreeRowMotion = { slide: false, isRevealed: () => false };

/** Animates only when the row count changes, so renames, git updates and scrolling stay still. */
export function treeRowMotion(previous: VisibleFileNode[], next: VisibleFileNode[]): TreeRowMotion {
  if (next.length === previous.length || previous.length === 0) return STILL;
  const known = new Set(previous.map((item) => item.node.path));
  const grew = next.length > previous.length;
  return { slide: true, isRevealed: (path) => grew && !known.has(path) };
}

export function useTreeRowMotion(nodes: VisibleFileNode[]): TreeRowMotion {
  const [previous, setPrevious] = useState(nodes);
  const [motion, setMotion] = useState<TreeRowMotion>(STILL);
  if (previous !== nodes) {
    setPrevious(nodes);
    setMotion(treeRowMotion(previous, nodes));
  }
  return motion;
}
