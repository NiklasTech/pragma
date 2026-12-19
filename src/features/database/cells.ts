import { formatBytes } from "@/features/editor/preview/zoom";

import type { Cell, PartialCell } from "./types";

/** The grid shows the start of long values; the value panel shows the rest. */
const MAX_SHOWN = 300;

export function isPartial(cell: Cell): cell is PartialCell {
  return typeof cell === "object" && cell !== null;
}

/** One line for the grid. NULL is an empty string here; the grid marks it itself. */
export function cellLine(cell: Cell): string {
  if (cell === null) return "";
  if (isPartial(cell) && cell.kind === "blob") return `(${formatBytes(cell.size)})`;
  const text = isPartial(cell) ? cell.preview : String(cell);
  return text.slice(0, MAX_SHOWN).replace(/\r?\n/g, " ");
}

/** The value as copied or shown in full, as far as it was sent. */
export function cellText(cell: Cell): string {
  if (cell === null) return "";
  if (isPartial(cell)) return cell.preview;
  return String(cell);
}

/** Objects and arrays in a text column, indented; null for anything else. */
export function prettyJson(cell: Cell): string | null {
  if (typeof cell !== "string" || !/^\s*[[{]/.test(cell)) return null;
  try {
    return JSON.stringify(JSON.parse(cell), null, 2);
  } catch {
    return null;
  }
}

/** A row as an object, for copying as JSON. */
export function rowObject(columns: string[], row: Cell[]): Record<string, unknown> {
  return Object.fromEntries(
    columns.map((column, index) => {
      const cell = row[index] ?? null;
      return [column, isPartial(cell) ? cell.preview : cell];
    }),
  );
}

const CHAR_WIDTH = 7.4;
const CELL_PADDING = 22;
const ROWS_TO_MEASURE = 50;

/** Starting widths in pixels, from the header and the first rows. */
export function columnWidths(columns: string[], rows: Cell[][]): number[] {
  return columns.map((column, index) => {
    const longest = rows.slice(0, ROWS_TO_MEASURE).reduce(
      (max, row) => Math.max(max, cellLine(row[index] ?? null).length),
      // The header also holds the sort arrow.
      column.length + 3,
    );
    return Math.round(Math.min(360, Math.max(72, longest * CHAR_WIDTH + CELL_PADDING)));
  });
}
