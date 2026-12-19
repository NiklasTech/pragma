import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ArrowUp, Key } from "@phosphor-icons/react";

import {
  ActionContextMenu,
  type ActionItem,
  type ActionMenuSpec,
} from "@/shared/components/ui/action-menu";
import { Button } from "@/shared/components/ui/button";
import { copyToClipboard } from "@/shared/lib/clipboard";
import { cn } from "@/shared/lib/utils";

import { cellLine, cellText, columnWidths, isPartial, rowObject } from "../cells";
import type { Cell, SortBy } from "../types";
import type { GridEditing, RowMark } from "../useTableEditing";
import { CellEditor, type EditorExit } from "./CellEditor";

const ROW_HEIGHT = 26;
const HEADER_HEIGHT = 30;
const NUMBER_WIDTH = 56;
const MIN_WIDTH = 48;
const MAX_WIDTH = 1200;

export interface CellPosition {
  row: number;
  column: number;
}

export interface GridColumn {
  name: string;
  /** Shown after the name, for example "INTEGER". */
  type?: string;
  primaryKey?: boolean;
}

interface ResultGridProps {
  columns: GridColumn[];
  rows: Cell[][];
  /** The number of the first row, from 1. */
  firstRow?: number;
  selected: CellPosition | null;
  onSelect: (position: CellPosition) => void;
  sort?: SortBy[];
  onSort?: (column: string) => void;
  /** Adds a filter for the value of a cell. */
  onFilter?: (column: string, cell: Cell, keep: boolean) => void;
  label: string;
  /** Present when values can be changed. */
  editing?: GridEditing;
  /** How many rows at the top are new and have no number yet. */
  newRows?: number;
  /** Opens a value that does not fit into one line in the panel. */
  onEditLong?: (position: CellPosition) => void;
  /** Names the part of the table shown; the grid scrolls to the top when it changes. */
  part?: string;
}

const STEPS: Record<string, [row: number, column: number]> = {
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
  PageUp: [-20, 0],
  PageDown: [20, 0],
};

const ROW_TONE: Record<NonNullable<RowMark>, string> = {
  inserted: "bg-status-success/10",
  deleted: "bg-status-error/10 text-fg-subtle",
  changed: "",
};

const clamp = (value: number, max: number) => Math.min(max, Math.max(0, value));

/** A table of values that stays fast with many rows and many columns: only the visible part exists. */
export function ResultGrid({
  columns,
  rows,
  firstRow = 1,
  selected,
  onSelect,
  sort = [],
  onSort,
  onFilter,
  label,
  editing,
  newRows = 0,
  onEditLong,
  part,
}: ResultGridProps) {
  const [typing, setTyping] = useState<(CellPosition & { text: string }) | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    setTyping(null);
  }, [part]);

  // New rows are at the top, out of sight when the grid is scrolled.
  const newRowsBefore = useRef(newRows);
  useEffect(() => {
    if (newRows > newRowsBefore.current && scrollRef.current) scrollRef.current.scrollTop = 0;
    newRowsBefore.current = newRows;
  }, [newRows]);
  const [widths, setWidths] = useState(() =>
    columnWidths(
      columns.map((column) => `${column.name} ${column.type ?? ""}`),
      rows,
    ),
  );

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 12,
    paddingStart: HEADER_HEIGHT,
    scrollPaddingStart: HEADER_HEIGHT,
  });
  const columnVirtualizer = useVirtualizer({
    horizontal: true,
    count: columns.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => widths[index] ?? 120,
    overscan: 3,
    paddingStart: NUMBER_WIDTH,
    scrollPaddingStart: NUMBER_WIDTH,
  });

  const totalWidth = columnVirtualizer.getTotalSize();
  const visibleColumns = columnVirtualizer.getVirtualItems();

  const resize = (index: number) => (event: PointerEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const startWidth = widths[index];
    const move = (next: globalThis.PointerEvent) => {
      const width = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, startWidth + next.clientX - startX));
      setWidths((current) => current.map((old, item) => (item === index ? width : old)));
      columnVirtualizer.resizeItem(index, width);
    };
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  };

  const startTyping = (position: CellPosition, text?: string) => {
    if (!editing?.isEditable(position.row, position.column)) return;
    const cell = rows[position.row]?.[position.column] ?? null;
    if (text === undefined && (isPartial(cell) || /[\r\n]/.test(cellText(cell)))) {
      onEditLong?.(position);
      return;
    }
    setTyping({ ...position, text: text ?? cellText(cell) });
  };

  const move = (rowStep: number, columnStep: number) => {
    if (!selected) return;
    const next = {
      row: clamp(selected.row + rowStep, rows.length - 1),
      column: clamp(selected.column + columnStep, columns.length - 1),
    };
    onSelect(next);
    rowVirtualizer.scrollToIndex(next.row);
    columnVirtualizer.scrollToIndex(next.column);
  };

  const finishTyping = (value: string, exit: EditorExit) => {
    if (!typing) return;
    const before = rows[typing.row]?.[typing.column] ?? null;
    // Leaving a NULL without typing anything keeps it.
    if (before !== null || value !== "") editing?.set(typing.row, typing.column, value);
    setTyping(null);
    if (exit === "stay") return;
    scrollRef.current?.focus();
    move(exit === "down" ? 1 : 0, exit === "right" ? 1 : 0);
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (!selected || typing) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "c") {
      event.preventDefault();
      void copyToClipboard(cellText(rows[selected.row]?.[selected.column] ?? null));
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const step = STEPS[event.key];
    if (step) {
      event.preventDefault();
      move(step[0], step[1]);
    } else if (event.key === "Enter" || event.key === "F2") {
      event.preventDefault();
      startTyping(selected);
    } else if (event.key.length === 1) {
      // Typing on a selected cell replaces its value.
      event.preventDefault();
      startTyping(selected, event.key);
    }
  };

  const editItems = (position: CellPosition): ActionItem[] => {
    if (!editing) return [];
    const mark = editing.mark(position.row);
    const canEdit = editing.isEditable(position.row, position.column);
    return [
      { key: "e", label: "edit value", disabled: !canEdit, onSelect: () => startTyping(position) },
      {
        key: "u",
        label: "set to NULL",
        disabled: !canEdit,
        onSelect: () => editing.set(position.row, position.column, null),
      },
      { key: "d", label: "duplicate row", onSelect: () => editing.duplicate(position.row) },
      ...(mark
        ? [{ key: "z", label: "undo edits of row", onSelect: () => editing.undo(position.row) }]
        : []),
      ...(mark === null || mark === "changed"
        ? [
            {
              key: "r",
              label: "delete row",
              danger: true,
              onSelect: () => editing.remove(position.row),
            },
          ]
        : []),
    ];
  };

  const menu = (): ActionMenuSpec | null => {
    if (!selected || !rows[selected.row]) return null;
    const row = rows[selected.row];
    const cell = row[selected.column] ?? null;
    const name = columns[selected.column].name;
    const names = columns.map((column) => column.name);
    const canFilter = onFilter !== undefined && !isPartial(cell);
    return {
      head: name,
      groups: [
        {
          items: [
            {
              key: "c",
              label: "copy value",
              disabled: cell === null,
              onSelect: () => void copyToClipboard(cellText(cell)),
            },
            {
              key: "j",
              label: "copy row as JSON",
              onSelect: () => void copyToClipboard(JSON.stringify(rowObject(names, row), null, 2)),
            },
            {
              key: "n",
              label: "copy column name",
              onSelect: () => void copyToClipboard(name),
            },
          ],
        },
        {
          items: canFilter
            ? [
                {
                  key: "f",
                  label: cell === null ? "show only NULL" : "show only this value",
                  onSelect: () => onFilter(name, cell, true),
                },
                {
                  key: "x",
                  label: cell === null ? "hide NULL" : "hide this value",
                  onSelect: () => onFilter(name, cell, false),
                },
              ]
            : [],
        },
        { items: editItems(selected) },
      ],
    };
  };

  return (
    <ActionContextMenu menu={menu}>
      <div
        ref={scrollRef}
        role="grid"
        aria-label={label}
        aria-rowcount={rows.length + 1}
        aria-colcount={columns.length}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        className="relative h-full min-h-0 overflow-auto overscroll-none bg-bg-root font-mono text-ui-xs outline-none"
      >
        <div
          style={{ width: totalWidth, height: rowVirtualizer.getTotalSize() }}
          className="relative"
        >
          <div
            role="row"
            style={{ height: HEADER_HEIGHT, width: totalWidth }}
            className="sticky top-0 z-20 border-b border-border-subtle bg-bg-ground"
          >
            <div
              style={{ width: NUMBER_WIDTH }}
              className="sticky left-0 z-10 h-full border-r border-border-subtle bg-bg-ground"
            />
            {visibleColumns.map((item) => {
              const column = columns[item.index];
              const order = sort.find((entry) => entry.column === column.name);
              return (
                <div
                  key={item.key}
                  role="columnheader"
                  aria-sort={order ? (order.descending ? "descending" : "ascending") : undefined}
                  style={{ left: item.start, width: item.size }}
                  className="absolute inset-y-0 flex border-r border-border-subtle"
                >
                  <Button
                    variant="ghost"
                    disabled={!onSort}
                    onClick={() => onSort?.(column.name)}
                    title={column.type ? `${column.name}, ${column.type}` : column.name}
                    className="h-full min-w-0 flex-1 justify-start gap-1.5 rounded-none px-2 text-ui-xs text-fg-default disabled:opacity-100"
                  >
                    {column.primaryKey && (
                      <Key size={12} weight="fill" className="shrink-0 text-status-warning" />
                    )}
                    <span className="min-w-0 truncate">{column.name}</span>
                    {column.type && (
                      <span className="min-w-0 truncate text-ui-2xs font-normal text-fg-subtle lowercase">
                        {column.type}
                      </span>
                    )}
                    {order &&
                      (order.descending ? (
                        <ArrowDown size={12} className="ml-auto shrink-0 text-primary" />
                      ) : (
                        <ArrowUp size={12} className="ml-auto shrink-0 text-primary" />
                      ))}
                  </Button>
                  <span
                    aria-hidden="true"
                    onPointerDown={resize(item.index)}
                    className="absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize touch-none hover:bg-primary/40"
                  />
                </div>
              );
            })}
          </div>

          {rowVirtualizer.getVirtualItems().map((virtualRow) => {
            const row = rows[virtualRow.index];
            const isSelectedRow = selected?.row === virtualRow.index;
            const mark = editing?.mark(virtualRow.index) ?? null;
            return (
              <div
                key={virtualRow.key}
                role="row"
                aria-rowindex={virtualRow.index + 2}
                style={{
                  height: ROW_HEIGHT,
                  width: totalWidth,
                  transform: `translateY(${virtualRow.start}px)`,
                }}
                className={cn(
                  "absolute top-0 left-0 border-b border-border-subtle/60",
                  isSelectedRow ? "bg-bg-active" : "hover:bg-bg-hover",
                  mark && ROW_TONE[mark],
                )}
              >
                <div
                  style={{ width: NUMBER_WIDTH }}
                  className="sticky left-0 z-10 flex h-full items-center justify-end border-r border-border-subtle bg-bg-ground px-2 text-ui-2xs text-fg-subtle tabular-nums select-none"
                >
                  {virtualRow.index < newRows ? "new" : firstRow + virtualRow.index - newRows}
                </div>
                {visibleColumns.map((item) => {
                  const cell = row[item.index] ?? null;
                  const isSelected = isSelectedRow && selected.column === item.index;
                  const position = { row: virtualRow.index, column: item.index };
                  const isChanged = editing?.isChanged(position.row, position.column) ?? false;
                  const isTyping =
                    typing?.row === position.row && typing.column === position.column;
                  return (
                    <div
                      key={item.key}
                      role="gridcell"
                      aria-selected={isSelected}
                      onPointerDown={() => onSelect(position)}
                      onDoubleClick={() => startTyping(position)}
                      style={{ left: item.start, width: item.size }}
                      className={cn(
                        "absolute inset-y-0 flex items-center border-r border-border-subtle/60 px-2",
                        typeof cell === "number" && "justify-end tabular-nums",
                        isChanged && mark === "changed" && "bg-status-warning/15",
                        mark === "deleted" && "line-through",
                        isSelected && "ring-1 ring-primary ring-inset",
                      )}
                    >
                      {isTyping && (
                        <CellEditor
                          label={columns[item.index].name}
                          initial={typing.text}
                          onCommit={finishTyping}
                          onCancel={() => {
                            setTyping(null);
                            scrollRef.current?.focus();
                          }}
                        />
                      )}
                      {cell === null ? (
                        <span className="text-fg-subtle italic">
                          {mark === "inserted" && !isChanged ? "default" : "NULL"}
                        </span>
                      ) : (
                        <span
                          className={cn(
                            "truncate whitespace-pre",
                            isPartial(cell) && cell.kind === "blob" && "text-fg-subtle",
                          )}
                        >
                          {cellLine(cell)}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </ActionContextMenu>
  );
}
