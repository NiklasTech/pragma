import { describe, expect, it } from "vite-plus/test";
import { branchWorktree, worktreeFromCheckoutError } from "./branchWorktree";

describe("worktreeFromCheckoutError", () => {
  it("reads the worktree from git's refusal", () => {
    expect(
      worktreeFromCheckoutError(
        "git checkout failed: fatal: 'feat/x' is already checked out at '/Users/me/wt/x'",
      ),
    ).toBe("/Users/me/wt/x");
    expect(
      worktreeFromCheckoutError("fatal: 'feat/x' is already used by worktree at '/tmp/wt x'"),
    ).toBe("/tmp/wt x");
  });

  it("ignores other checkout errors", () => {
    expect(worktreeFromCheckoutError("error: pathspec 'nope' did not match")).toBeNull();
  });
});

describe("branchWorktree", () => {
  it("returns the worktree of a branch checked out elsewhere", () => {
    const branches = [
      { name: "main", is_head: true, worktree_path: null },
      { name: "feat/x", is_head: false, worktree_path: "/wt/x" },
    ];
    expect(branchWorktree(branches, "feat/x")).toBe("/wt/x");
    expect(branchWorktree(branches, "main")).toBeNull();
    expect(branchWorktree(branches, "missing")).toBeNull();
  });
});
