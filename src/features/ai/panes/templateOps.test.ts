import { describe, expect, it } from "vite-plus/test";

import { presetPaneCount, type PresetNode, type PresetPane } from "./layoutPresets";
import { MAX_PANES } from "./operations";
import {
  nodeAt,
  removePane,
  repeatPane,
  roomFor,
  setPane,
  setSizes,
  splitPane,
  starterLayouts,
} from "./templateOps";

const shell: PresetPane = { type: "pane", start: "shell" };
const agent: PresetPane = { type: "pane", start: "cli", cliProviderId: "anthropic-claude" };
const pair: PresetNode = {
  type: "split",
  direction: "horizontal",
  sizes: [60, 40],
  children: [shell, agent],
};

function panesOf(layout: PresetNode): PresetPane[] {
  return layout.type === "pane" ? [layout] : layout.children.flatMap(panesOf);
}

describe("editing a layout", () => {
  it("adds a pane beside another in the same row and leaves the rest alone", () => {
    const { layout, path } = splitPane(pair, [0], "horizontal");
    expect(layout).toMatchObject({ sizes: [30, 30, 40], children: [shell, shell, agent] });
    expect(path).toEqual([1]);
  });

  it("adds a pane below by splitting across the row", () => {
    const { layout, path } = splitPane(pair, [1], "vertical");
    expect(nodeAt(layout, [1])).toMatchObject({ direction: "vertical", children: [agent, agent] });
    expect(path).toEqual([1, 1]);
  });

  it("makes one pane several, stacked inside a row", () => {
    const { layout, path } = repeatPane(pair, [1], 3);
    expect(nodeAt(layout, [1])).toMatchObject({ direction: "vertical" });
    expect(panesOf(layout).map((pane) => pane.start)).toEqual(["shell", "cli", "cli", "cli"]);
    expect(path).toEqual([1, 0]);
    expect(repeatPane(shell, [], 2).layout).toMatchObject({ direction: "horizontal" });
  });

  it("removes panes, gives their room to the rest and keeps the last one", () => {
    const three = splitPane(pair, [0], "horizontal").layout;
    const { layout } = removePane(three, [0]);
    expect(layout.type === "split" && layout.sizes.map(Math.round)).toEqual([43, 57]);
    const nested = splitPane(pair, [1], "vertical").layout;
    const collapsed = removePane(nested, [1, 0]);
    expect([collapsed.layout, collapsed.path]).toEqual([pair, [1]]);
    expect(removePane(shell, []).layout).toBe(shell);
  });

  it("never exceeds the pane limit", () => {
    let layout: PresetNode = shell;
    for (let i = 0; i < MAX_PANES + 3; i += 1) layout = splitPane(layout, [], "vertical").layout;
    layout = repeatPane(pair, [0], MAX_PANES - 1).layout;
    expect(presetPaneCount(layout)).toBe(MAX_PANES);
    expect(roomFor(layout)).toBe(1);
    expect(splitPane(layout, [1], "vertical").layout).toBe(layout);
    expect(repeatPane(layout, [1], 2).layout).toBe(layout);
  });

  it("changes a pane or the sizes only where the path leads", () => {
    expect(nodeAt(setPane(pair, [1], shell), [1])).toEqual(shell);
    expect(setPane(pair, [5], shell)).toBe(pair);
    expect(setSizes(pair, [], [20, 80])).toMatchObject({ sizes: [20, 80] });
    expect(setSizes(pair, [], [100])).toBe(pair);
  });

  it("starts from layouts that fit", () => {
    const [first] = starterLayouts(agent);
    expect(panesOf(first.layout).map((pane) => pane.start)).toEqual([
      "shell",
      "shell",
      "cli",
      "cli",
      "cli",
    ]);
    for (const starter of starterLayouts(agent)) {
      expect(presetPaneCount(starter.layout)).toBeLessThanOrEqual(MAX_PANES);
    }
  });
});
