import { describe, expect, it } from "vite-plus/test";

import { dockLeaf, dropZoneAt } from "./dropZone";
import { createLeaf, createSplit, createTabs, type PaneRoot } from "./operations";

const group = (id: string) => createTabs([createLeaf(`s-${id}`, id)], id, `group-${id}`);

function shape(node: PaneRoot): unknown {
  if (!node) return null;
  if (node.type === "tabs") return node.children.map((leaf) => leaf.id).join(",");
  return { [node.direction === "horizontal" ? "row" : "col"]: node.children.map(shape) };
}

const big = { left: 0, top: 0, width: 1000, height: 800 };

describe("dropZoneAt", () => {
  it("splits near an edge and swaps in the middle", () => {
    expect(dropZoneAt(big, 500, 400)).toBe("center");
    expect(dropZoneAt(big, 40, 400)).toBe("left");
    expect(dropZoneAt(big, 960, 400)).toBe("right");
    expect(dropZoneAt(big, 500, 30)).toBe("top");
    expect(dropZoneAt(big, 500, 780)).toBe("bottom");
  });

  it("picks the closer edge in a corner", () => {
    expect(dropZoneAt(big, 20, 100)).toBe("left");
    expect(dropZoneAt(big, 200, 10)).toBe("top");
  });

  it("only offers edges that leave both halves large enough", () => {
    const narrow = { left: 0, top: 0, width: 500, height: 800 };
    expect(dropZoneAt(narrow, 10, 400)).toBe("center");
    expect(dropZoneAt(narrow, 250, 10)).toBe("top");
    const flat = { left: 0, top: 0, width: 1000, height: 300 };
    expect(dropZoneAt(flat, 500, 5)).toBe("center");
    expect(dropZoneAt(flat, 5, 150)).toBe("left");
  });
});

describe("dockLeaf", () => {
  it("moves a pane to the left of another", () => {
    const row = createSplit("horizontal", [group("a"), group("b")], undefined, "row");
    expect(shape(dockLeaf(row, "b", "a", "left"))).toEqual({ row: ["b", "a"] });
  });

  it("stacks a pane below another and keeps the rest", () => {
    const row = createSplit("horizontal", [group("a"), group("b"), group("c")], undefined, "row");
    expect(shape(dockLeaf(row, "c", "a", "bottom"))).toEqual({
      row: [{ col: ["a", "c"] }, "b"],
    });
  });

  it("puts a pane above another inside a column", () => {
    const col = createSplit("vertical", [group("a"), group("b")], undefined, "col");
    const row = createSplit("horizontal", [col, group("c")], undefined, "row");
    expect(shape(dockLeaf(row, "c", "b", "top"))).toEqual({ col: ["a", "c", "b"] });
  });

  it("leaves the layout alone for a drop on itself or an unknown pane", () => {
    const row = createSplit("horizontal", [group("a"), group("b")], undefined, "row");
    expect(dockLeaf(row, "a", "a", "left")).toBe(row);
    expect(dockLeaf(row, "x", "a", "left")).toBe(row);
  });
});
