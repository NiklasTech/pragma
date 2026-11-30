import { describe, expect, it } from "vite-plus/test";
import { continuesRow, joinRows, type TerminalRow } from "./terminalRows";

function row(text: string, wrapped = false): TerminalRow {
  return { text, columns: Array.from({ length: text.length }, (_, i) => i + 1), wrapped };
}

const cut = row("● It is in packages/some/very/long/folder");
const COLS = cut.text.length;
const rest = row("  /Item.tsx:12 now.");

describe("continuesRow", () => {
  it("joins a word cut at the right edge with its indented rest", () => {
    expect(continuesRow(cut, rest, COLS)).toBe(true);
  });

  it("does not join a short word that only happens to end at the edge", () => {
    const full = row("● Done, see the changes in src/app/a.ts");
    expect(full.text.length).toBeGreaterThanOrEqual(COLS - 3);
    expect(continuesRow(full, row("  and the tests."), COLS)).toBe(false);
  });

  it("does not join a row that ends before the edge", () => {
    expect(continuesRow(row("● short line"), rest, COLS)).toBe(false);
  });

  it("always joins a row xterm wrapped", () => {
    expect(continuesRow(row("anything"), row("goes on", true), COLS)).toBe(true);
  });
});

describe("joinRows", () => {
  it("drops the indent of a cut word's rest and keeps each character's cell", () => {
    const joined = joinRows([cut, rest], 5);
    expect(joined.text).toBe("● It is in packages/some/very/long/folder/Item.tsx:12 now.");
    expect(joined.positions[COLS]).toEqual({ x: 3, y: 6 });
    expect(joined.positions[COLS - 1]).toEqual({ x: COLS, y: 5 });
  });

  it("keeps a wrapped row whole", () => {
    expect(joinRows([row("src/a/b"), row(" c.ts", true)], 1).text).toBe("src/a/b c.ts");
  });
});
