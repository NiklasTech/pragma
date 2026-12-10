import type { DebugVariable } from "./client";

/** How far above the paused line values are shown. */
export const INLINE_VALUE_LINES = 30;
const MAX_VALUE = 40;
const MAX_PER_LINE = 4;

export interface InlineValue {
  /** 1-based line the values are shown at the end of. */
  line: number;
  text: string;
}

const IDENTIFIER = /[A-Za-z_$][\w$]*/g;

function clip(value: string): string {
  const flat = value.replace(/\s+/g, " ");
  return flat.length > MAX_VALUE ? `${flat.slice(0, MAX_VALUE)}…` : flat;
}

function stripComment(text: string): string {
  const hash = text.search(/(^|\s)#/);
  const slashes = text.indexOf("//");
  const cuts = [hash, slashes].filter((index) => index >= 0);
  return cuts.length ? text.slice(0, Math.min(...cuts)) : text;
}

/**
 * The values of the frame's variables on the lines up to the paused one: each line lists the
 * variables it names, once, as `name = value`. Properties after a dot are not variables.
 */
export function inlineValues(
  lineText: (line: number) => string,
  pausedLine: number,
  variables: readonly DebugVariable[],
): InlineValue[] {
  const byName = new Map(variables.map((variable) => [variable.name, variable.value]));
  if (byName.size === 0) return [];
  const result: InlineValue[] = [];
  const first = Math.max(1, pausedLine - INLINE_VALUE_LINES);
  for (let line = first; line <= pausedLine; line++) {
    const text = stripComment(lineText(line));
    const names: string[] = [];
    for (const match of text.matchAll(IDENTIFIER)) {
      const name = match[0];
      const before = text.slice(0, match.index).trimEnd();
      if (before.endsWith(".") || !byName.has(name) || names.includes(name)) continue;
      names.push(name);
      if (names.length === MAX_PER_LINE) break;
    }
    if (names.length) {
      result.push({
        line,
        text: names.map((name) => `${name} = ${clip(byName.get(name) ?? "")}`).join(", "),
      });
    }
  }
  return result;
}

/** The expression under the cursor for hover: an identifier with the dotted path before it. */
export function expressionAt(
  text: string,
  offset: number,
): { from: number; to: number; text: string } | null {
  const isWord = (char: string | undefined) => !!char && /[\w$]/.test(char);
  if (!isWord(text[offset]) && !isWord(text[offset - 1])) return null;
  let to = offset;
  while (isWord(text[to])) to++;
  let from = offset;
  while (
    from > 0 &&
    (isWord(text[from - 1]) || (text[from - 1] === "." && isWord(text[from - 2])))
  ) {
    from--;
  }
  const expression = text.slice(from, to);
  if (!/^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*$/.test(expression)) return null;
  return { from, to, text: expression };
}
