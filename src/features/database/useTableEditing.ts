import { useMemo } from "react";

import { isPartial } from "./cells";
import {
  addRow,
  keyName,
  keyOf,
  NO_EDITS,
  setInserted,
  setValue,
  toChanges,
  toggleDelete,
  undoRow,
  useTableEdits,
} from "./edits";
import type {
  Assignment,
  Cell,
  DatabaseColumn,
  DatabaseConnection,
  DatabaseTable,
  TablePage,
} from "./types";

export type RowMark = "inserted" | "deleted" | "changed" | null;

/** What the grid needs to show edits and to make new ones; positions are those of `rows`. */
export interface GridEditing {
  isEditable: (row: number, column: number) => boolean;
  mark: (row: number) => RowMark;
  isChanged: (row: number, column: number) => boolean;
  set: (row: number, column: number, value: string | null) => void;
  remove: (row: number) => void;
  duplicate: (row: number) => void;
  undo: (row: number) => void;
}

const newId = () => crypto.randomUUID();

/** Why the rows of a table cannot be edited; null when they can. */
export function lockedReason(
  connection: DatabaseConnection,
  table: DatabaseTable | undefined,
): string | null {
  if (connection.target.readOnly) return "This connection is read-only";
  if (!table) return "This table is not known";
  if (table.kind === "view") return "Views cannot be edited";
  if (!table.columns.some((column) => column.primaryKey !== null)) {
    return "Without a primary key the rows cannot be edited";
  }
  return null;
}

/** The rows of a page with the unsaved edits in them, new rows first. */
export function useTableEditing(
  tabId: string,
  table: DatabaseTable | undefined,
  page: TablePage | undefined,
  locked: boolean,
) {
  const edits = useTableEdits((s) => s.byTab[tabId]) ?? NO_EDITS;
  const change = useTableEdits((s) => s.change);

  return useMemo(() => {
    const columns: DatabaseColumn[] = table?.columns ?? [];
    const names = page?.columns ?? [];
    const { inserts } = edits;
    const keys: (Assignment[] | null)[] = (page?.rows ?? []).map((row) =>
      keyOf(columns, names, row),
    );

    const rows: Cell[][] = [
      ...inserts.map((row) => names.map((name) => row.values[name] ?? null)),
      ...(page?.rows ?? []).map((row, index) => {
        const key = keys[index];
        const set = key && edits.updates[keyName(key)]?.set;
        if (!set) return row;
        return row.map((cell, column) => (names[column] in set ? set[names[column]] : cell));
      }),
    ];

    const inserted = (row: number) => (row < inserts.length ? inserts[row] : undefined);
    const keyAt = (row: number) => keys[row - inserts.length] ?? null;
    const writable = names.map((name) => {
      const column = columns.find((item) => item.name === name);
      return column !== undefined && !column.generated;
    });

    const editing: GridEditing | undefined = locked
      ? undefined
      : {
          isEditable: (row, column) => {
            if (!writable[column]) return false;
            if (inserted(row)) return true;
            const key = keyAt(row);
            return key !== null && !(keyName(key) in edits.deletes);
          },
          mark: (row) => {
            if (inserted(row)) return "inserted";
            const key = keyAt(row);
            if (!key) return null;
            if (keyName(key) in edits.deletes) return "deleted";
            return keyName(key) in edits.updates ? "changed" : null;
          },
          isChanged: (row, column) => {
            const key = keyAt(row);
            const values = inserted(row)?.values ?? (key && edits.updates[keyName(key)]?.set);
            return Boolean(values && names[column] in values);
          },
          set: (row, column, value) => {
            const name = names[column];
            const own = inserted(row);
            const key = keyAt(row);
            const original = page?.rows[row - inserts.length]?.[column] ?? null;
            if (own) change(tabId, (current) => setInserted(current, own.id, name, value));
            else if (key) {
              change(tabId, (current) => setValue(current, key, name, value, original));
            }
          },
          remove: (row) => {
            const own = inserted(row);
            const key = keyAt(row);
            if (own) change(tabId, (current) => undoRow(current, { id: own.id }));
            else if (key) change(tabId, (current) => toggleDelete(current, key));
          },
          duplicate: (row) => {
            const values: Record<string, string | null> = {};
            rows[row].forEach((cell, column) => {
              const info = columns.find((item) => item.name === names[column]);
              // The copy needs a key of its own, and cut values would be copied incomplete.
              if (!writable[column] || info?.primaryKey !== null || isPartial(cell)) return;
              values[names[column]] = cell === null ? null : String(cell);
            });
            change(tabId, (current) => addRow(current, newId(), values));
          },
          undo: (row) => {
            const own = inserted(row);
            const key = keyAt(row);
            if (own) change(tabId, (current) => undoRow(current, { id: own.id }));
            else if (key) change(tabId, (current) => undoRow(current, { key }));
          },
        };

    return {
      rows,
      newRows: inserts.length,
      changes: toChanges(edits),
      editing,
      keyAt,
      addRow: () => change(tabId, (current) => addRow(current, newId())),
    };
  }, [edits, change, table, page, locked, tabId]);
}
