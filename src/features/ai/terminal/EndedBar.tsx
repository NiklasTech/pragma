import { ArrowClockwise, Play } from "@phosphor-icons/react";

import { Button } from "@/shared/components/ui/button";

/** Shown over a pane whose program ended, for example after Ctrl+C: start it again from here. */
export function EndedBar({
  name,
  exitCode,
  canResume,
  onResume,
  onRestart,
}: {
  name: string;
  exitCode: number | null;
  /** The CLI can go on with its conversation. */
  canResume: boolean;
  onResume: () => void;
  onRestart: () => void;
}) {
  const code = exitCode !== null && exitCode !== 0 ? ` with exit code ${exitCode}` : "";
  return (
    <div className="absolute inset-x-2 bottom-2 z-10 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-bg-surface px-3 py-2 shadow-lg">
      <span className="text-ui-sm text-fg-default">
        {name} ended{code}.{" "}
        <span className="text-fg-muted">
          Press Enter to {canResume ? "continue the conversation" : "start it again"}.
        </span>
      </span>
      <div className="flex items-center gap-1.5">
        {canResume && (
          <Button size="xs" variant="outline" onClick={onRestart}>
            <ArrowClockwise size={12} />
            New conversation
          </Button>
        )}
        <Button size="xs" onClick={canResume ? onResume : onRestart}>
          <Play size={12} />
          {canResume ? "Continue" : "Start again"}
        </Button>
      </div>
    </div>
  );
}
