import { describe, expect, it } from "vite-plus/test";

import { edgeAtPointer, paneSizeLimits } from "./resizeLock";

describe("edgeAtPointer", () => {
  // Two edges of a row of three panes, at x = 300 and x = 600, 400 px tall.
  const edges = [
    { left: 300, top: 0, width: 1, height: 400 },
    { left: 600, top: 0, width: 1, height: 400 },
  ];

  it("finds the edge within reach of the pointer", () => {
    expect(edgeAtPointer(edges, 296, 200, "horizontal", 6)).toBe(0);
    expect(edgeAtPointer(edges, 605, 10, "horizontal", 6)).toBe(1);
  });

  it("returns -1 away from the edges or past their ends", () => {
    expect(edgeAtPointer(edges, 450, 200, "horizontal", 6)).toBe(-1);
    expect(edgeAtPointer(edges, 300, 450, "horizontal", 6)).toBe(-1);
  });

  it("measures across the other axis in a stacked group", () => {
    const rows = [{ left: 0, top: 250, width: 800, height: 1 }];
    expect(edgeAtPointer(rows, 400, 255, "vertical", 6)).toBe(0);
    expect(edgeAtPointer(rows, 400, 270, "vertical", 6)).toBe(-1);
  });
});

describe("paneSizeLimits", () => {
  const lock = { handle: 0, sizes: [30, 30, 40] };

  it("lets the two panes beside the dragged edge change", () => {
    expect(paneSizeLimits(0, lock, "160px")).toEqual({ minSize: "160px" });
    expect(paneSizeLimits(1, lock, "160px")).toEqual({ minSize: "160px" });
  });

  it("holds every other pane at its size", () => {
    expect(paneSizeLimits(2, lock, "160px")).toEqual({ minSize: "40%", maxSize: "40%" });
  });

  it("leaves panes free when no edge is dragged", () => {
    expect(paneSizeLimits(2, null, "160px")).toEqual({ minSize: "160px" });
  });
});
