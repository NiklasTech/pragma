import { describe, expect, it } from "vite-plus/test";

import { markSize, outputBySize, shiftMarks } from "./sizeMarks";

const WIDE = { cols: 120, rows: 30 };
const NARROW = { cols: 40, rows: 30 };

describe("markSize", () => {
  it("notes every change, also without output in between, but no repeated size", () => {
    let marks = markSize([], 0, WIDE);
    marks = markSize(marks, 10, WIDE);
    marks = markSize(marks, 10, NARROW);
    marks = markSize(marks, 10, WIDE);
    expect(marks).toEqual([
      { at: 0, ...WIDE },
      { at: 10, ...NARROW },
      { at: 10, ...WIDE },
    ]);
  });

  it("keeps the newest marks when there are very many", () => {
    let marks = markSize([], 0, WIDE);
    for (let cols = 1; cols <= 600; cols += 1) marks = markSize(marks, cols, { cols, rows: 30 });
    expect(marks).toHaveLength(500);
    expect(marks[marks.length - 1]?.cols).toBe(600);
  });
});

describe("shiftMarks", () => {
  it("keeps the size that was current where the output is cut", () => {
    const marks = [
      { at: 0, ...WIDE },
      { at: 10, ...NARROW },
      { at: 50, ...WIDE },
    ];
    expect(shiftMarks(marks, 20)).toEqual([
      { at: 0, ...NARROW },
      { at: 30, ...WIDE },
    ]);
  });
});

describe("outputBySize", () => {
  it("splits the output where the size changed", () => {
    const marks = [
      { at: 0, ...WIDE },
      { at: 3, ...NARROW },
    ];
    expect(outputBySize("abcdef", marks)).toEqual([
      { size: WIDE, data: "abc" },
      { size: NARROW, data: "def" },
    ]);
  });

  it("passes through a size that printed nothing", () => {
    const marks = [
      { at: 0, ...WIDE },
      { at: 3, ...NARROW },
      { at: 3, ...WIDE },
    ];
    expect(outputBySize("abcdef", marks).map((piece) => piece.data)).toEqual(["abc", "", "def"]);
  });

  it("leaves out a size that has no output yet and keeps output from before the first mark", () => {
    expect(outputBySize("abc", [{ at: 3, ...WIDE }])).toEqual([{ size: null, data: "abc" }]);
    expect(outputBySize("abc", [])).toEqual([{ size: null, data: "abc" }]);
  });
});
