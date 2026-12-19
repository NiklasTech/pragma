import { useRef, type ReactNode } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  CaretDown,
  CaretRight,
  Database,
  Eye,
  Key,
  Lock,
  Minus,
  Spinner,
  Table,
  Terminal,
  TreeStructure,
} from "@phosphor-icons/react";

import { ActionContextMenu, type ActionMenuSpec } from "@/shared/components/ui/action-menu";
import { Button } from "@/shared/components/ui/button";
import { cn } from "@/shared/lib/utils";

import { useLiveDatabases } from "../live";
import { openConsole, openTable } from "../openDatabase";
import type { TreeRow } from "../treeRows";

const ROW_HEIGHT = 26;
const INDENT: Record<TreeRow["kind"], number> = {
  connection: 4,
  console: 22,
  note: 26,
  schema: 22,
  group: 22,
  table: 34,
  column: 62,
};

/** How much further rows below a schema are indented. */
const NESTED = 14;

function Caret({ open }: { open: boolean }) {
  const Icon = open ? CaretDown : CaretRight;
  return <Icon size={11} className="shrink-0 text-fg-subtle" />;
}

function RowContent({ row }: { row: TreeRow }): ReactNode {
  const opening = useLiveDatabases(
    (s) => row.kind === "connection" && s.byId[row.connection.id]?.state === "opening",
  );
  switch (row.kind) {
    case "connection":
      return (
        <>
          <Caret open={row.open} />
          {opening ? (
            <Spinner size={14} className="shrink-0 animate-spin" />
          ) : (
            <Database size={14} className="shrink-0 text-status-info" />
          )}
          <span className="truncate text-fg-default">{row.connection.name}</span>
          {row.connection.target.readOnly && (
            <Lock size={11} aria-label="Read-only" className="shrink-0 text-fg-subtle" />
          )}
        </>
      );
    case "console":
      return (
        <>
          <Terminal size={13} className="shrink-0" />
          <span className="truncate">{row.console.name}</span>
        </>
      );
    case "note":
      return (
        <span className={cn("truncate", row.error ? "text-status-error" : "text-fg-subtle")}>
          {row.text}
        </span>
      );
    case "schema":
      return (
        <>
          <Caret open={row.open} />
          <TreeStructure size={13} className="shrink-0" />
          <span className="truncate text-fg-default">{row.name}</span>
        </>
      );
    case "group":
      return (
        <>
          <Caret open={row.open} />
          <span className="truncate">{row.label}</span>
          <span className="text-ui-2xs text-fg-subtle tabular-nums">{row.count}</span>
        </>
      );
    case "table":
      return (
        <>
          {row.table.kind === "view" ? (
            <Eye size={13} className="shrink-0" />
          ) : (
            <Table size={13} className="shrink-0" />
          )}
          <span className="truncate text-fg-default">{row.table.name}</span>
        </>
      );
    case "column":
      return (
        <>
          {row.column.primaryKey !== null ? (
            <Key size={11} weight="fill" className="shrink-0 text-status-warning" />
          ) : (
            <Minus size={11} className="shrink-0 text-fg-subtle" />
          )}
          <span className="truncate">{row.column.name}</span>
          <span className="truncate text-ui-2xs text-fg-subtle lowercase">
            {row.column.dataType}
          </span>
        </>
      );
  }
}

/** Connections with their consoles, tables and columns. */
export function DatabaseTree({
  rows,
  activeKey,
  onToggle,
  menuFor,
}: {
  rows: TreeRow[];
  /** The row whose tab is open in the editor. */
  activeKey: string | null;
  onToggle: (row: TreeRow) => void;
  menuFor: (row: TreeRow) => ActionMenuSpec | null;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    getItemKey: (index) => rows[index].key,
    overscan: 10,
  });

  const activate = (row: TreeRow) => {
    if (row.kind === "table") openTable(row.connection.id, row.schema, row.table.name);
    else if (row.kind === "console") openConsole(row.console);
    else onToggle(row);
  };

  return (
    <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-1.5">
      <div
        role="tree"
        aria-label="Databases"
        className="relative"
        style={{ height: virtualizer.getTotalSize() }}
      >
        {virtualizer.getVirtualItems().map((item) => {
          const row = rows[item.index];
          const extra = "nested" in row && row.nested ? NESTED : 0;
          return (
            <ActionContextMenu key={item.key} menu={() => menuFor(row)}>
              <div
                role="treeitem"
                aria-expanded={"open" in row ? row.open : undefined}
                aria-selected={row.key === activeKey}
                style={{ height: ROW_HEIGHT, transform: `translateY(${item.start}px)` }}
                className={cn(
                  "absolute inset-x-0 top-0 flex items-center rounded-[5px]",
                  row.key === activeKey ? "bg-bg-active" : "hover:bg-bg-hover",
                )}
              >
                {row.kind === "table" && (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={row.open ? "Hide columns" : "Show columns"}
                    onClick={() => onToggle(row)}
                    style={{ left: 16 + extra }}
                    className="absolute z-10 size-4 hover:bg-transparent"
                  >
                    <Caret open={row.open} />
                  </Button>
                )}
                <Button
                  variant="ghost"
                  title={row.kind === "note" ? row.text : undefined}
                  onClick={() => activate(row)}
                  style={{ paddingLeft: INDENT[row.kind] + extra }}
                  className="h-full min-w-0 flex-1 justify-start gap-1.5 rounded-[5px] pr-2 font-mono text-ui-xs font-normal hover:bg-transparent"
                >
                  <RowContent row={row} />
                </Button>
              </div>
            </ActionContextMenu>
          );
        })}
      </div>
    </div>
  );
}
