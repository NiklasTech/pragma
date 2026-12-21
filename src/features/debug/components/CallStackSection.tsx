import { Button } from "@/shared/components/ui/button";
import { cn } from "@/shared/lib/utils";
import { useDebugExceptions } from "../exceptionBreakpoints";
import { frameLocation } from "../frameLocation";
import { useDebugStore } from "../store";
import { SectionLabel } from "@/shared/components/SectionLabel";

export function CallStackSection({ isRunning }: { isRunning: boolean }) {
  const frames = useDebugStore((state) => state.frames);
  const selectedFrameId = useDebugStore((state) => state.selectedFrameId);
  const selectFrame = useDebugStore((state) => state.selectFrame);
  const isStopped = useDebugStore((state) => state.isStopped);
  const activeSessionId = useDebugStore((state) => state.activeSessionId);
  const exception = useDebugExceptions((state) =>
    activeSessionId ? state.details[activeSessionId] : undefined,
  );

  return (
    <div className="space-y-1.5">
      <SectionLabel title="Call stack" count={frames.length} />
      {isStopped && exception && (
        <div role="alert" className="space-y-0.5 rounded-md bg-status-error/10 px-2 py-1.5">
          <div className="text-ui-xs font-semibold text-status-error">
            {exception.type ? `Paused on ${exception.type}` : "Paused on an exception"}
          </div>
          {exception.message && (
            <div className="max-h-24 overflow-auto font-mono text-ui-xs whitespace-pre-wrap break-words text-fg-default">
              {exception.message}
            </div>
          )}
        </div>
      )}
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
