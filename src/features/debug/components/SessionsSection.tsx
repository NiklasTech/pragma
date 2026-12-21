import { Stop } from "@phosphor-icons/react";

import { Button } from "@/shared/components/ui/button";
import { IconButton } from "@/shared/components/ui/icon-button";
import { cn } from "@/shared/lib/utils";
import type { DebugSessionView } from "../debugSessions";
import { useDebugStore } from "../store";
import { SectionLabel } from "@/shared/components/SectionLabel";

function sessionState(session: DebugSessionView): string {
  if (session.status === "running") return session.isStopped ? "paused" : "running";
  return session.status;
}

/** The debug sessions that run at once; the selected one's stack and variables show below. */
export function SessionsSection() {
  const sessions = useDebugStore((state) => state.sessions);
  const activeSessionId = useDebugStore((state) => state.activeSessionId);
  const selectSession = useDebugStore((state) => state.selectSession);
  const stopSession = useDebugStore((state) => state.stopSession);
  const list = Object.values(sessions).sort((a, b) => Number(a.id) - Number(b.id));

  if (list.length < 2) return null;

  return (
    <div className="space-y-1.5">
      <SectionLabel title="Sessions" count={list.length} />
      <div className="space-y-0.5">
        {list.map((session) => (
          <div key={session.id} className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="xs"
              onClick={() => selectSession(session.id)}
              className={cn(
                "h-6 min-w-0 flex-1 justify-between gap-2 px-2 text-left font-normal",
                session.id === activeSessionId && "bg-bg-active",
              )}
            >
              <span className="truncate text-ui-xs text-fg-default">{session.sessionName}</span>
              <span
                className={cn(
                  "shrink-0 text-ui-xs",
                  session.status === "error" ? "text-status-error" : "text-fg-muted",
                )}
              >
                {sessionState(session)}
              </span>
            </Button>
            <IconButton
              icon={Stop}
              label={`Stop ${session.sessionName}`}
              size="sm"
              onClick={() => void stopSession(session.id)}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
