import { cn } from "@/shared/lib/utils";

import type { PaneDropZone } from "./dropZone";

const ZONE_BOX: Record<PaneDropZone, string> = {
  center: "top-0 right-0 bottom-0 left-0",
  left: "top-0 right-1/2 bottom-0 left-0",
  right: "top-0 right-0 bottom-0 left-1/2",
  top: "top-0 right-0 bottom-1/2 left-0",
  bottom: "top-1/2 right-0 bottom-0 left-0",
};

/** Shows where a dragged pane lands: the whole pane to swap, or the half it splits off. */
export function PaneDropPreview({ zone }: { zone: PaneDropZone }) {
  return (
    <div
      aria-hidden="true"
      data-pane-drop-zone={zone}
      className={cn(
        "pointer-events-none absolute z-20 animate-in rounded-well bg-accent/10 ring-2 ring-accent/60 transition-[top,right,bottom,left] duration-(--motion-fast) ease-(--motion-ease-out) ring-inset fade-in-0",
        ZONE_BOX[zone],
      )}
    />
  );
}
