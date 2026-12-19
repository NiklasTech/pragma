import { beforeEach, describe, expect, it } from "vite-plus/test";

import { useFileExplorerStore } from "@/shared/stores/fileExplorer";
import { useOpenRepositoriesStore } from "@/shared/stores/openRepositories";

import {
  findPaneInSpace,
  focusInActiveSpace,
  keepsForeignPane,
  runningEverywhere,
  showInThisTab,
} from "./foreignPanes";
import { collectLeaves } from "./layout";
import { MAX_PANES } from "./operations";
import { paneTreeKey, useAgentsPanesStore } from "./store";

const leaves = (root: string) =>
  collectLeaves(useAgentsPanesStore.getState().trees[paneTreeKey(root)]?.root ?? null);

describe("panes of several repositories in one tab", () => {
  beforeEach(() => {
    useAgentsPanesStore.setState({ trees: {} });
    useOpenRepositoriesStore.getState().clear();
    useOpenRepositoriesStore.getState().add("/b");
    useOpenRepositoriesStore.getState().add("/a");
    useFileExplorerStore.setState({ rootPath: "/a" });
  });

  it("notes the repository only on panes of another one", () => {
    const panes = useAgentsPanesStore.getState();
    panes.openSession("/a", "own", "/a");
    expect(showInThisTab("guest", "/b")).toBe(true);
    expect(leaves("/a").map((leaf) => [leaf.sessionId, leaf.rootPath])).toEqual([
      ["own", undefined],
      ["guest", "/b"],
    ]);
    expect(leaves("/b")).toEqual([]);
  });

  it("keeps guests when the own sessions are synced, until they are gone", () => {
    const panes = useAgentsPanesStore.getState();
    panes.openSession("/a", "own", "/a");
    panes.openSession("/a", "guest", "/b");
    panes.syncSessions("/a", ["own"], () => true);
    expect(leaves("/a")).toHaveLength(2);
    panes.syncSessions("/a", ["own"], () => false);
    expect(leaves("/a").map((leaf) => leaf.sessionId)).toEqual(["own"]);
  });

  it("finds a guest in the active space instead of leaving it", () => {
    useAgentsPanesStore.getState().openSession("/a", "guest", "/b");
    expect(focusInActiveSpace("guest")).toBe(true);
    expect(focusInActiveSpace("unknown")).toBe(false);
    const { spaces } = useOpenRepositoriesStore.getState();
    const other = spaces.find((space) => space.folders.includes("/b"));
    expect(
      other && findPaneInSpace(other, useAgentsPanesStore.getState().trees, "guest"),
    ).toBeNull();
  });

  it("stops at the pane limit", () => {
    for (let i = 0; i < MAX_PANES; i += 1) showInThisTab(`s${i}`, "/b");
    expect(showInThisTab("one-more", "/b")).toBe(false);
  });
});

describe("keepsForeignPane", () => {
  const known = new Set(["here"]);

  it("waits for a repository that has not loaded and drops what is really gone", () => {
    expect(keepsForeignPane("/b", "any", ["/a", "/b"], ["/a"], known)).toBe(true);
    expect(keepsForeignPane("/b", "here", ["/a", "/b"], ["/b"], known)).toBe(true);
    expect(keepsForeignPane("/b", "gone", ["/a", "/b"], ["/b"], known)).toBe(false);
    expect(keepsForeignPane("/b", "here", ["/a"], ["/b"], known)).toBe(false);
  });
});

describe("runningEverywhere", () => {
  it("lists running sessions by repository, without archived ones and children", () => {
    const sessions = [
      { id: "b1", rootPath: "/b" },
      { id: "a1", rootPath: "/a" },
      { id: "idle", rootPath: "/a" },
      { id: "old", rootPath: "/a", archived: true },
      { id: "child", rootPath: "/a", parentId: "a1" },
      { id: "closed", rootPath: "/c" },
    ];
    const running = runningEverywhere(sessions, ["/a", "/b"], (id) => id !== "idle");
    expect(running.map((session) => session.id)).toEqual(["a1", "b1"]);
  });
});
