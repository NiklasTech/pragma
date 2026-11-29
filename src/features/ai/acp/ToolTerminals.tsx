import { Stop } from "@phosphor-icons/react";
import { useEffect, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";

import { Button } from "@/shared/components/ui/button";
import { cn } from "@/shared/lib/utils";

import {
  exitLabel,
  stopAgentTerminal,
  terminalLines,
  useAgentTerminalsStore,
  watchAgentTerminal,
  type AgentTerminal,
} from "./agentTerminals";

/** Output lines while the tool call is folded. */
const PREVIEW_LINES = 6;

function useAgentTerminals(terminalIds: string[]): (AgentTerminal | null | undefined)[] {
  const key = terminalIds.join("\n");
  useEffect(() => {
    const stops = key.split("\n").map(watchAgentTerminal);
    return () => stops.forEach((stop) => stop());
  }, [key]);
  return useAgentTerminalsStore(useShallow((state) => terminalIds.map((id) => state.byId[id])));
}

export function AgentTerminalView({
  terminalId,
  terminal,
  preview,
}: {
  terminalId: string;
  terminal: AgentTerminal;
  preview: boolean;
}) {
  const lines = terminalLines(terminal.output);
  const shown = preview ? lines.slice(-PREVIEW_LINES) : lines;
  const hidden = lines.length - shown.length;
  const exit = exitLabel(terminal.exitStatus);
  const failed = terminal.exitStatus !== null && terminal.exitStatus.exitCode !== 0;

  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      {(hidden > 0 || (terminal.truncated && !preview)) && (
        <span className="font-mono text-ui-2xs text-fg-subtle">
          {hidden > 0 ? `${hidden} earlier ${hidden === 1 ? "line" : "lines"}` : "Earlier output"}
        </span>
      )}
      {shown.length > 0 && (
        <div
          className={cn(
            "flex flex-col font-mono text-ui-2xs leading-relaxed text-fg-muted",
            !preview && "overflow-x-auto",
          )}
        >
          {shown.map((line, index) => (
            <span key={index} className={cn("whitespace-pre", preview && "truncate")}>
              {line || " "}
            </span>
          ))}
        </div>
      )}
      <div className="flex items-center gap-2 font-mono text-ui-2xs">
        {exit ? (
          <span className={failed ? "text-status-error" : "text-fg-subtle"}>{exit}</span>
        ) : (
          <>
            <span className="text-fg-subtle">Running</span>
            {terminal.stoppable && (
              <Button
                variant="ghost"
                size="xs"
                aria-label="Stop command"
                title="Stop this command"
                onClick={() => void stopAgentTerminal(terminalId).catch(() => {})}
              >
                <Stop weight="fill" data-icon="inline-start" />
                Stop
              </Button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

interface ToolTerminalsProps {
  terminalIds: string[];
  preview: boolean;
  /** Shown when Pragma no longer has any of the terminals. */
  fallback?: ReactNode;
}

/// The given terminals of a tool call, in the order of `terminalIds`.
export function ToolTerminalList({
  terminalIds,
  terminals,
  preview,
  fallback = null,
}: ToolTerminalsProps & { terminals: (AgentTerminal | null | undefined)[] }) {
  const known = terminalIds.flatMap((id, index) => {
    const terminal = terminals[index];
    return terminal ? [{ id, terminal }] : [];
  });
  if (known.length === 0) return <>{fallback}</>;
  return (
    <div className="flex flex-col gap-1.5">
      {known.map(({ id, terminal }) => (
        <AgentTerminalView key={id} terminalId={id} terminal={terminal} preview={preview} />
      ))}
    </div>
  );
}

/// The live output of the commands a tool call runs in Pragma's terminals.
export function ToolTerminals(props: ToolTerminalsProps) {
  const terminals = useAgentTerminals(props.terminalIds);
  return <ToolTerminalList {...props} terminals={terminals} />;
}
