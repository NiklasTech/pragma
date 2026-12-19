import { describe, expect, it } from "vite-plus/test";

import { cellLine, columnWidths, prettyJson, rowObject } from "./cells";

describe("cells", () => {
  it("shows one line per value", () => {
    expect(cellLine("a\nb")).toBe("a b");
    expect(cellLine(0)).toBe("0");
    expect(cellLine({ kind: "blob", preview: "00ff", size: 2048 })).toBe("(2.0 KB)");
    expect(cellLine("x".repeat(1000))).toHaveLength(300);
  });

  it("indents JSON and leaves other text alone", () => {
    expect(prettyJson('{"a":[1]}')).toBe('{\n  "a": [\n    1\n  ]\n}');
    expect(prettyJson("{broken")).toBeNull();
    expect(prettyJson("12")).toBeNull();
    expect(prettyJson(null)).toBeNull();
  });

  it("turns a row into an object", () => {
    expect(rowObject(["id", "note"], [1, null])).toEqual({ id: 1, note: null });
  });

  it("keeps column widths readable", () => {
    const [small, large] = columnWidths(["id", "text"], [[1, "x".repeat(500)]]);
    expect(small).toBe(72);
    expect(large).toBe(360);
  });
});
