/** A terminal row's text and, for every character, the 1-based cell column it starts in. */
export interface TerminalRow {
  text: string;
  columns: number[];
  /** xterm wrapped the previous row into this one. */
  wrapped: boolean;
}

const EDGE_SLACK = 3;
const MAX_INDENT = 8;

/**
 * Whether `next` continues `row`: xterm wrapped it, or a program such as Claude Code cut a word
 * at the right edge and went on in the next row, often indented. Such programs move a word that
 * fits on one row to the next row whole, so only a word longer than a row counts as cut.
 */
export function continuesRow(row: TerminalRow, next: TerminalRow, cols: number): boolean {
  if (next.wrapped) return true;
  const end = row.text.trimEnd();
  if (!end) return false;
  const lastColumn = row.columns[end.length - 1] ?? 0;
  if (lastColumn < cols - EDGE_SLACK) return false;
  const rest = next.text.trimStart();
  const indent = next.text.length - rest.length;
  if (indent > MAX_INDENT) return false;
  const tail = end.split(/\s/).pop() ?? "";
  const head = rest.split(/\s/)[0] ?? "";
  if (!tail || !head) return false;
  return tail.length + head.length > cols - indent;
}

export interface JoinedRows {
  text: string;
  /** Cell of every character of `text`. */
  positions: { x: number; y: number }[];
}

/** Joins rows starting at `firstY`: wrapped rows whole, a cut word's continuation without its indent. */
export function joinRows(rows: TerminalRow[], firstY: number): JoinedRows {
  let text = "";
  const positions: { x: number; y: number }[] = [];
  rows.forEach((row, index) => {
    const skip = index > 0 && !row.wrapped ? row.text.length - row.text.trimStart().length : 0;
    const body =
      index < rows.length - 1 && !rows[index + 1].wrapped ? row.text.trimEnd() : row.text;
    for (let i = skip; i < body.length; i++) {
      text += body[i];
      positions.push({ x: row.columns[i] ?? i + 1, y: firstY + index });
    }
  });
  return { text, positions };
}
