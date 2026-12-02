import { findLeaf, type PaneRoot } from "./operations";
import { removeLeaf, splitBeside, type SplitDirection, type SplitPlacement } from "./split";

/** Where a dragged pane lands on another: in its place, or beside it on one edge. */
export type PaneDropZone = "center" | "left" | "right" | "top" | "bottom";

/** The smallest half a drop may split a pane into; below it only swapping is offered. */
export const MIN_DROP_PANE_WIDTH = 320;
export const MIN_DROP_PANE_HEIGHT = 180;

/** Share of a pane's width or height, from each edge, that splits instead of swapping. */
const EDGE_SHARE = 0.25;

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The zone under the pointer: the nearest edge that leaves both halves large enough, else center. */
export function dropZoneAt(box: Box, x: number, y: number): PaneDropZone {
  if (box.width <= 0 || box.height <= 0) return "center";
  const fx = (x - box.left) / box.width;
  const fy = (y - box.top) / box.height;
  const edges: [PaneDropZone, number][] = [];
  if (box.width / 2 >= MIN_DROP_PANE_WIDTH) edges.push(["left", fx], ["right", 1 - fx]);
  if (box.height / 2 >= MIN_DROP_PANE_HEIGHT) edges.push(["top", fy], ["bottom", 1 - fy]);
  let nearest: [PaneDropZone, number] | null = null;
  for (const edge of edges) {
    if (edge[1] < EDGE_SHARE && (!nearest || edge[1] < nearest[1])) nearest = edge;
  }
  return nearest ? nearest[0] : "center";
}

const EDGE_SPLITS: Record<
  Exclude<PaneDropZone, "center">,
  { direction: SplitDirection; placement: SplitPlacement }
> = {
  left: { direction: "horizontal", placement: "before" },
  right: { direction: "horizontal", placement: "after" },
  top: { direction: "vertical", placement: "before" },
  bottom: { direction: "vertical", placement: "after" },
};

/** Moves the pane `sourceLeafId` to an edge of the pane `targetLeafId`, splitting it there. */
export function dockLeaf(
  root: PaneRoot,
  sourceLeafId: string,
  targetLeafId: string,
  zone: Exclude<PaneDropZone, "center">,
): PaneRoot {
  const source = findLeaf(root, sourceLeafId);
  if (!source || sourceLeafId === targetLeafId || !findLeaf(root, targetLeafId)) return root;
  const { direction, placement } = EDGE_SPLITS[zone];
  return splitBeside(removeLeaf(root, sourceLeafId), targetLeafId, source, direction, placement);
}
