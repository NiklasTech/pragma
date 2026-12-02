import { useCallback, useRef } from "react";
import { create } from "zustand";

import { dropZoneAt, type PaneDropZone } from "./dropZone";

/// Pointer travel before a press on a pane header becomes a drag.
const DRAG_THRESHOLD_PX = 5;

interface PaneDragState {
  sourceLeafId: string | null;
  targetLeafId: string | null;
  zone: PaneDropZone;
  begin: (leafId: string) => void;
  setTarget: (leafId: string | null, zone: PaneDropZone) => void;
  end: () => void;
}

export const usePaneDragStore = create<PaneDragState>((set, get) => ({
  sourceLeafId: null,
  targetLeafId: null,
  zone: "center",
  begin: (leafId) => set({ sourceLeafId: leafId, targetLeafId: null, zone: "center" }),
  setTarget: (leafId, zone) => {
    const current = get();
    if (current.targetLeafId !== leafId || current.zone !== zone) {
      set({ targetLeafId: leafId, zone });
    }
  },
  end: () => set({ sourceLeafId: null, targetLeafId: null, zone: "center" }),
}));

/// The pane leaf under the pointer and the drop zone of it, read from its card's `data-pane-leaf`.
export function paneDropAt(
  clientX: number,
  clientY: number,
): { leafId: string; zone: PaneDropZone } | null {
  const card = document
    .elementFromPoint(clientX, clientY)
    ?.closest<HTMLElement>("[data-pane-leaf]");
  const leafId = card?.dataset.paneLeaf;
  if (!card || !leafId) return null;
  return { leafId, zone: dropZoneAt(card.getBoundingClientRect(), clientX, clientY) };
}

/// Pointer handlers that drag a pane by its header and drop it onto or beside another pane.
export function usePaneHeaderDrag(
  leafId: string,
  onDrop: (targetLeafId: string, zone: PaneDropZone) => void,
) {
  const startRef = useRef<{ x: number; y: number; pointerId: number } | null>(null);

  const onPointerDown = useCallback((event: React.PointerEvent<HTMLElement>) => {
    // Portaled menus and dialogs bubble through React but sit outside the header in the DOM.
    if (event.button !== 0 || !(event.target instanceof Element)) return;
    if (!event.currentTarget.contains(event.target)) return;
    if (event.target.closest("button, [data-pane-actions]")) return;
    startRef.current = { x: event.clientX, y: event.clientY, pointerId: event.pointerId };
    // Capture keeps the moves coming while the pointer crosses terminals and browser frames.
    event.currentTarget.setPointerCapture(event.pointerId);
  }, []);

  const onPointerMove = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      const start = startRef.current;
      if (!start || start.pointerId !== event.pointerId) return;
      const drag = usePaneDragStore.getState();
      if (drag.sourceLeafId !== leafId) {
        const distance = Math.hypot(event.clientX - start.x, event.clientY - start.y);
        if (distance < DRAG_THRESHOLD_PX) return;
        drag.begin(leafId);
      }
      const target = paneDropAt(event.clientX, event.clientY);
      const other = target && target.leafId !== leafId ? target : null;
      usePaneDragStore.getState().setTarget(other?.leafId ?? null, other?.zone ?? "center");
    },
    [leafId],
  );

  const finish = useCallback(
    (event: React.PointerEvent<HTMLElement>, drop: boolean) => {
      const start = startRef.current;
      if (!start || start.pointerId !== event.pointerId) return;
      startRef.current = null;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      const { sourceLeafId, targetLeafId, zone, end } = usePaneDragStore.getState();
      end();
      if (drop && sourceLeafId === leafId && targetLeafId) onDrop(targetLeafId, zone);
    },
    [leafId, onDrop],
  );

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp: (event: React.PointerEvent<HTMLElement>) => finish(event, true),
    onPointerCancel: (event: React.PointerEvent<HTMLElement>) => finish(event, false),
  };
}
