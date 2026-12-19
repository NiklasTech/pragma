import { useMemo, useState } from "react";
import { ClockCounterClockwise } from "@phosphor-icons/react";

import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/components/ui/popover";
import { cn } from "@/shared/lib/utils";

import { useConnectionsStore } from "../connections";

const SHOWN = 50;

/** The statements that ran against this database; a click adds one to the console. */
export function HistoryPopover({
  connectionId,
  onPick,
}: {
  connectionId: string;
  onPick: (sql: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const history = useConnectionsStore((s) => s.history);

  const entries = useMemo(() => {
    const query = search.trim().toLowerCase();
    const seen = new Set<string>();
    return history
      .filter((entry) => {
        if (entry.connectionId !== connectionId || seen.has(entry.sql)) return false;
        seen.add(entry.sql);
        return entry.sql.toLowerCase().includes(query);
      })
      .slice(0, SHOWN);
  }, [history, connectionId, search]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button variant="ghost" size="sm">
            <ClockCounterClockwise size={13} />
            History
          </Button>
        }
      />
      <PopoverContent align="end" className="w-[460px] gap-1 p-1.5">
        <Input
          autoFocus
          aria-label="Search history"
          placeholder="Search history"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          className="h-7 text-ui-xs"
        />
        <div className="max-h-80 overflow-y-auto">
          {entries.length === 0 && (
            <p className="px-2 py-3 text-ui-xs text-fg-muted">
              {search ? "Nothing found." : "Statements you run show up here."}
            </p>
          )}
          {entries.map((entry) => (
            <Button
              key={`${entry.at}:${entry.sql}`}
              variant="ghost"
              title={entry.sql}
              onClick={() => {
                setOpen(false);
                onPick(entry.sql);
              }}
              className="h-auto w-full flex-col items-start gap-0.5 px-2 py-1.5 font-normal"
            >
              <span className="line-clamp-2 w-full text-left font-mono text-ui-xs whitespace-normal text-fg-default">
                {entry.sql}
              </span>
              <span
                className={cn(
                  "w-full truncate text-left text-ui-2xs",
                  entry.error ? "text-status-error" : "text-fg-subtle",
                )}
              >
                {new Date(entry.at).toLocaleString("en-US", {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
                {entry.error ? `, ${entry.error}` : `, ${entry.durationMs.toFixed(1)} ms`}
              </span>
            </Button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
