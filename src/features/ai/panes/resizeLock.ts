/** The panes beside the dragged edge, and the sizes (percent) every pane had when the drag began. */
export interface ResizeLock {
  handle: number;
  sizes: number[];
}

interface EdgeBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Index of the group's edge under the pointer, or -1. Measured from the edges' boxes, since the
 * library's hover state resets whenever pane limits change.
 */
export function edgeAtPointer(
  edges: readonly EdgeBox[],
  x: number,
  y: number,
  orientation: "horizontal" | "vertical",
  reach: number,
): number {
  return edges.findIndex((edge) => {
    const along =
      orientation === "horizontal"
        ? y >= edge.top && y <= edge.top + edge.height
        : x >= edge.left && x <= edge.left + edge.width;
    const center =
      orientation === "horizontal" ? edge.left + edge.width / 2 : edge.top + edge.height / 2;
    const across = orientation === "horizontal" ? x : y;
    return along && Math.abs(across - center) <= reach;
  });
}

/**
 * Size limits of a pane while an edge is dragged: only the two panes beside that edge change,
 * so a drag stops at the neighbor's minimum instead of pushing panes further away.
 */
export function paneSizeLimits(
  index: number,
  lock: ResizeLock | null,
  minSize: string,
): { minSize: string; maxSize?: string } {
  if (!lock || index === lock.handle || index === lock.handle + 1) return { minSize };
  const size = lock.sizes[index];
  if (size === undefined) return { minSize };
  return { minSize: `${size}%`, maxSize: `${size}%` };
}
