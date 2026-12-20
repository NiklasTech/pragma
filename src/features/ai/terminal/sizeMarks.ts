import type { TerminalSize } from "@/shared/lib/terminalRedraw";

/** The size a terminal had from this place in its kept output on. */
export interface SizeMark extends TerminalSize {
  at: number;
}

/** Dragging an edge for a while adds many sizes; older output then wraps at a later one. */
const MAX_MARKS = 500;

/** Notes a new size at the end of the output. Steps without output count too, as each rewraps. */
export function markSize(marks: readonly SizeMark[], at: number, size: TerminalSize): SizeMark[] {
  const last = marks[marks.length - 1];
  if (last && last.cols === size.cols && last.rows === size.rows) return [...marks];
  return [...marks, { at, cols: size.cols, rows: size.rows }].slice(-MAX_MARKS);
}

/** Moves the marks along when the oldest output is dropped; the size at the cut stays. */
export function shiftMarks(marks: readonly SizeMark[], dropped: number): SizeMark[] {
  if (dropped <= 0) return [...marks];
  const first = Math.max(0, marks.filter((mark) => mark.at <= dropped).length - 1);
  return marks.slice(first).map((mark) => ({ ...mark, at: Math.max(0, mark.at - dropped) }));
}

/** The output in pieces, each with the size it was drawn for. */
export function outputBySize(
  output: string,
  marks: readonly SizeMark[],
): { size: TerminalSize | null; data: string }[] {
  const inside = marks.filter((mark) => mark.at < output.length);
  const starts = inside[0]?.at === 0 ? inside : [null, ...inside];
  return starts.map((mark, index) => ({
    size: mark && { cols: mark.cols, rows: mark.rows },
    data: output.slice(mark?.at ?? 0, starts[index + 1]?.at),
  }));
}
