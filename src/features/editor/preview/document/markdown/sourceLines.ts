import type { HastNode } from "./hast";

export interface LineMark {
  /** Line in the file, from 1. */
  line: number;
  /** Distance from the top of the scrolled content in pixels. */
  top: number;
}

/**
 * Names the file's line on every top-level block, so the preview and the editor can find each
 * other. `offset` counts the lines cut off above, such as front matter.
 */
export function rehypeSourceLines({ offset }: { offset: number }) {
  return (tree: HastNode) => {
    for (const child of tree.children ?? []) {
      const line = child.position?.start?.line;
      if (child.type !== "element" || line === undefined) continue;
      child.properties = { ...child.properties, dataLine: String(line + offset) };
    }
  };
}

function between(value: number, from: number, to: number, start: number, end: number): number {
  return to === from ? start : start + ((value - from) / (to - from)) * (end - start);
}

/** Where a line sits in the preview; lines inside a block are placed in proportion. */
export function topForLine(marks: readonly LineMark[], line: number): number {
  const next = marks.findIndex((mark) => mark.line > line);
  if (next === 0) return between(line, 1, marks[0].line, 0, marks[0].top);
  if (next === -1) return marks[marks.length - 1]?.top ?? 0;
  const before = marks[next - 1];
  return between(line, before.line, marks[next].line, before.top, marks[next].top);
}

/** The line at a height of the preview, the reverse of `topForLine`. */
export function lineForTop(marks: readonly LineMark[], top: number): number {
  const next = marks.findIndex((mark) => mark.top > top);
  if (next === 0) return between(top, 0, marks[0].top, 1, marks[0].line);
  if (next === -1) return marks[marks.length - 1]?.line ?? 1;
  const before = marks[next - 1];
  return between(top, before.top, marks[next].top, before.line, marks[next].line);
}
