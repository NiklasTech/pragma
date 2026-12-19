import { create } from "zustand";

import { isPartial } from "./cells";
import type { Assignment, Cell, Change, DatabaseColumn } from "./types";

type Values = Record<string, string | null>;

/** Edits of a table that are not saved yet. Rows are named by their primary key. */
export interface TableEdits {
  updates: Record<string, { key: Assignment[]; set: Values }>;
  deletes: Record<string, Assignment[]>;
  /** Newest first. Columns without a value get their default. */
  inserts: { id: string; values: Values }[];
}

export const NO_EDITS: TableEdits = { updates: {}, deletes: {}, inserts: [] };

const without = <T>(record: Record<string, T>, name: string): Record<string, T> => {
  const { [name]: _removed, ...rest } = record;
  return rest;
};

/** The primary key of a row as it was read; null when the row cannot be named by one. */
export function keyOf(
  columns: DatabaseColumn[],
  names: string[],
  row: Cell[],
): Assignment[] | null {
  const key: Assignment[] = [];
  for (const column of columns) {
    if (column.primaryKey === null) continue;
    const cell = row[names.indexOf(column.name)] ?? null;
    if (cell === null || isPartial(cell)) return null;
    key.push({ column: column.name, value: String(cell) });
  }
  return key.length > 0 ? key : null;
}

export function keyName(key: Assignment[]): string {
  return JSON.stringify(key.map((part) => part.value));
}

/** Sets a value of a row; setting it back to what the table holds takes the edit out again. */
export function setValue(
  edits: TableEdits,
  key: Assignment[],
  column: string,
  value: string | null,
  original: Cell,
): TableEdits {
  const name = keyName(key);
  const before = edits.updates[name]?.set ?? {};
  const isOriginal =
    !isPartial(original) && value === (original === null ? null : String(original));
  const set = isOriginal ? without(before, column) : { ...before, [column]: value };
  const updates =
    Object.keys(set).length > 0
      ? { ...edits.updates, [name]: { key, set } }
      : without(edits.updates, name);
  return { ...edits, updates };
}

export function toggleDelete(edits: TableEdits, key: Assignment[]): TableEdits {
  const name = keyName(key);
  const deletes =
    name in edits.deletes ? without(edits.deletes, name) : { ...edits.deletes, [name]: key };
  return { ...edits, deletes };
}

export function addRow(edits: TableEdits, id: string, values: Values = {}): TableEdits {
  return { ...edits, inserts: [{ id, values }, ...edits.inserts] };
}

export function setInserted(
  edits: TableEdits,
  id: string,
  column: string,
  value: string | null,
): TableEdits {
  return {
    ...edits,
    inserts: edits.inserts.map((row) =>
      row.id === id ? { ...row, values: { ...row.values, [column]: value } } : row,
    ),
  };
}

/** Takes back everything about one row: its values, its deletion, or the new row itself. */
export function undoRow(
  edits: TableEdits,
  row: { key: Assignment[] } | { id: string },
): TableEdits {
  if ("id" in row) {
    return { ...edits, inserts: edits.inserts.filter((item) => item.id !== row.id) };
  }
  const name = keyName(row.key);
  return {
    ...edits,
    updates: without(edits.updates, name),
    deletes: without(edits.deletes, name),
  };
}

const assignments = (values: Values): Assignment[] =>
  Object.entries(values).map(([column, value]) => ({ column, value }));

/**
 * The edits in the order they are saved: rows go first, so their unique values are free for others.
 * A deleted row needs no update.
 */
export function toChanges(edits: TableEdits): Change[] {
  return [
    ...Object.values(edits.deletes).map((key): Change => ({ kind: "delete", key })),
    ...Object.entries(edits.updates)
      .filter(([name]) => !(name in edits.deletes))
      .map(([, { key, set }]): Change => ({ kind: "update", key, set: assignments(set) })),
    ...[...edits.inserts]
      .reverse()
      .map((row): Change => ({ kind: "insert", values: assignments(row.values) })),
  ];
}

interface TableEditsState {
  /** By tab. They stay when the tab is closed, so opening the table again brings them back. */
  byTab: Record<string, TableEdits>;
  change: (tabId: string, change: (edits: TableEdits) => TableEdits) => void;
  clear: (tabId: string) => void;
}

export const useTableEdits = create<TableEditsState>((set) => ({
  byTab: {},
  change: (tabId, change) =>
    set((state) => ({
      byTab: { ...state.byTab, [tabId]: change(state.byTab[tabId] ?? NO_EDITS) },
    })),
  clear: (tabId) => set((state) => ({ byTab: without(state.byTab, tabId) })),
}));
