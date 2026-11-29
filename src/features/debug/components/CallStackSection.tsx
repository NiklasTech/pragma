import { Button } from "@/shared/components/ui/button";
import { cn } from "@/shared/lib/utils";
import { frameLocation } from "../frameLocation";
import { useDebugStore } from "../store";
import { SectionLabel } from "./DebugPanelParts";

export function CallStackSection({ isRunning }: { isRunning: boolean }) {
  const frames = useDebugStore((state) => state.frames);
  const selectedFrameId = useDebugStore((state) => state.selectedFrameId);
  const selectFrame = useDebugStore((state) => state.selectFrame);

  return (
    <div className="space-y-1.5">
      <SectionLabel title="Call Stack" count={frames.length} />
      <div className="space-y-0.5">
        {frames.length === 0 ? (
          <div className="px-1 py-1 text-ui-xs text-fg-muted">
            {isRunning ? "Running" : "Not paused"}
          </div>
        ) : (
          frames.map((frame) => (
            <Button
              variant="ghost"
              size="xs"
              key={frame.id}
              onClick={() => void selectFrame(frame.id)}
              title={frame.source?.path ?? frame.source?.name}
              className={cn(
                "h-6 w-full justify-between gap-2 px-2 text-left font-normal",
                frame.id === selectedFrameId && "bg-bg-active",
              )}
            >
              <span className="truncate text-ui-xs text-fg-default">{frame.name}</span>
              <span className="max-w-[50%] shrink-0 truncate text-ui-xs text-fg-muted">
                {frameLocation(frame)}
              </span>
            </Button>
          ))
        )}
      </div>
    </div>
  );
}
