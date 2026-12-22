import { describe, expect, it } from "vite-plus/test";

import { folderLabel, type FolderState } from "./folderStates";

const state = (worktree: FolderState["worktree"]): FolderState => ({
  path: "/work/wt-1",
  missing: false,
  worktree,
});

describe("folderLabel", () => {
  it("names a folder after itself", () => {
    expect(folderLabel("/work/shop", undefined, [])).toEqual({ name: "shop", detail: null });
    expect(folderLabel("/work/wt-1", state(null), [])).toEqual({ name: "wt-1", detail: null });
  });

  it("names a worktree after its repository and branch", () => {
    const worktree = { repository: "/work/shop", branch: "feature/prices" };
    expect(folderLabel("/work/wt-1", state(worktree), [])).toEqual({
      name: "shop",
      detail: "feature/prices",
    });
  });

  it("falls back to the folder without a branch", () => {
    const worktree = { repository: "/work/shop", branch: null };
    expect(folderLabel("/work/wt-1", state(worktree), []).detail).toBe("wt-1");
  });

  it("adds the parent folder when another open folder has the same name", () => {
    const open = ["/work/a/api", "/work/b/api", "/work/shop"];
    expect(folderLabel("/work/a/api", undefined, open)).toEqual({ name: "api", detail: "a" });
    expect(folderLabel("/work/b/api", undefined, open)).toEqual({ name: "api", detail: "b" });
    expect(folderLabel("/work/shop", undefined, open)).toEqual({ name: "shop", detail: null });
  });
});
