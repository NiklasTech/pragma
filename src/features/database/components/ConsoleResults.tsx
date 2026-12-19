import { useEffect, useRef, useState } from "react";
import { Sidebar } from "@phosphor-icons/react";

import { Button } from "@/shared/components/ui/button";
import { IconButton } from "@/shared/components/ui/icon-button";
import { cn } from "@/shared/lib/utils";

import { databaseApi } from "../api";
import { exportRows } from "../exportRows";
import { ROW_LIMIT, useConsoleRuns, type ConsoleRun, type RunResult } from "../consoleRuns";
import { GridWithValue } from "./GridWithValue";
import { Notice } from "./Notice";
import { RowsMenu } from "./RowsMenu";

const READS = /^\s*(select|with|values|table|show)\b/i;

/** How a statement went, in a few words. */
export function outcome(result: RunResult): string {
  const time = `${result.durationMs.toFixed(result.durationMs < 10 ? 1 : 0)} ms`;
  if (result.columns.length > 0) {
    const rows = result.rows.length;
    if (result.truncated) return `First ${ROW_LIMIT.toLocaleString("en-US")} rows, ${time}`;
    return `${rows.toLocaleString("en-US")} ${rows === 1 ? "row" : "rows"}, ${time}`;
  }
  if (result.affected === null) return `Done, ${time}`;
  return `${result.affected.toLocaleString("en-US")} ${
    result.affected === 1 ? "row" : "rows"
  } changed, ${time}`;
}

/** The results of a console's last run, one tab per statement. */
export function ConsoleResults({
  connectionId,
  consoleId,
  run,
}: {
  connectionId: string;
  consoleId: string;
  run: ConsoleRun;
}) {
  const [showValue, setShowValue] = useState(false);
  const select = useConsoleRuns((s) => s.select);
  const result = run.results[run.selected];
  const tabsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    tabsRef.current?.children[run.selected]?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
    });
  }, [run.results, run.selected]);

  if (run.error) return <Notice tone="error">{run.error}</Notice>;
  if (!result) {
    return (
      <div className="flex h-full items-center justify-center text-ui-sm text-fg-muted">
        {run.running ? "Running" : "Results show up here."}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-8 shrink-0 items-center gap-1 border-b border-border-subtle px-2">
        <div
          ref={tabsRef}
          role="tablist"
          aria-label="Results"
          className="flex min-w-0 flex-1 gap-1 overflow-x-auto"
        >
          {run.results.map((item, index) => (
            <Button
              key={index}
              role="tab"
              aria-selected={index === run.selected}
              variant="ghost"
              size="xs"
              title={item.sql}
              onClick={() => select(consoleId, index)}
              className={cn(
                "max-w-40 shrink-0 font-mono",
                index === run.selected && "bg-bg-active text-fg-default",
                item.error && "text-status-error",
              )}
            >
              <span className="truncate">{item.sql.replace(/\s+/g, " ").slice(0, 60)}</span>
            </Button>
          ))}
        </div>
        {!result.error && (
          <span className="shrink-0 text-ui-xs text-fg-muted tabular-nums">{outcome(result)}</span>
        )}
        <IconButton
          icon={Sidebar}
          label={showValue ? "Hide value panel" : "Show value panel"}
          weight={showValue ? "fill" : "regular"}
          aria-pressed={showValue}
          size="sm"
          className="-scale-x-100"
          disabled={result.columns.length === 0}
          onClick={() => setShowValue(!showValue)}
        />
        <RowsMenu
          // An export runs the query once more, to get all its rows.
          disabled={run.running || result.error !== null || !READS.test(result.sql)}
          onExport={(format) =>
            void exportRows("result", format, (path) =>
              databaseApi.exportQuery(connectionId, consoleId, result.sql, format, path),
            )
          }
        />
      </div>
      {result.error ? (
        <Notice tone="error">{result.error}</Notice>
      ) : (
        <div className="min-h-0 flex-1">
          {result.columns.length > 0 ? (
            <GridWithValue
              // A new run or another statement is another table.
              key={`${run.selected}:${result.durationMs}`}
              label="Result"
              columns={result.columns.map((name) => ({ name }))}
              rows={result.rows}
              showValue={showValue}
              onShowValue={setShowValue}
            />
          ) : (
            <div className="flex h-full items-center justify-center text-ui-sm text-fg-muted">
              {outcome(result)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
