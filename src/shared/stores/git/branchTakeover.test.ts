import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  live: false,
  openFolder: vi.fn(),
  toast: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("sonner", () => ({ toast: { info: mocks.toast } }));
vi.mock("@/shared/stores/ai", () => ({
  useAIStore: { getState: () => ({ chatSessions: [], workEnvironments: [] }) },
}));
vi.mock("@/features/ai/state/agentStates", () => ({
  useAgentStatesStore: { getState: () => ({ entries: {} }) },
}));
vi.mock("@/features/ai/terminal/runner", () => ({ getTerminalEntryStatus: () => null }));
vi.mock("@/features/ai/worktree/liveSessions", () => ({
  folderHasLiveSession: () => mocks.live,
}));
vi.mock("@/shared/hooks/useFileExplorer", () => ({ selectRootFolder: mocks.openFolder }));

const { checkoutTakingOver, takeOverBranch } = await import("./branchWorktree");

describe("takeOverBranch", () => {
  beforeEach(() => {
    mocks.invoke.mockReset();
    mocks.openFolder.mockReset();
    mocks.live = false;
  });

  it("frees the branch of an idle, clean worktree", async () => {
    mocks.invoke.mockResolvedValue({ outcome: "detached", worktreePath: "/wt/a" });
    await expect(takeOverBranch("/repo", "feat/a", "/wt/a")).resolves.toBe(true);
    expect(mocks.invoke).toHaveBeenCalledWith("git_release_branch", {
      repoPath: "/repo",
      branchName: "feat/a",
    });
    expect(mocks.openFolder).not.toHaveBeenCalled();
  });

  it("opens the worktree when an agent runs there, without touching it", async () => {
    mocks.live = true;
    await expect(takeOverBranch("/repo", "feat/a", "/wt/a")).resolves.toBe(false);
    expect(mocks.invoke).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(mocks.openFolder).toHaveBeenCalledWith("/wt/a"));
  });

  it("opens the worktree when it has uncommitted changes", async () => {
    mocks.invoke.mockResolvedValue({ outcome: "dirty", worktreePath: "/wt/a" });
    await expect(takeOverBranch("/repo", "feat/a", "/wt/a")).resolves.toBe(false);
    await vi.waitFor(() => expect(mocks.openFolder).toHaveBeenCalledWith("/wt/a"));
  });
});

describe("checkoutTakingOver", () => {
  beforeEach(() => {
    mocks.invoke.mockReset();
    mocks.live = false;
  });

  it("takes the branch over and retries once when git names its worktree", async () => {
    mocks.invoke.mockResolvedValue({ outcome: "detached", worktreePath: "/wt/a" });
    const checkout = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("fatal: 'feat/a' is already checked out at '/wt/a'"))
      .mockResolvedValueOnce("done");
    await expect(checkoutTakingOver("/repo", "feat/a", checkout)).resolves.toBe("done");
    expect(checkout).toHaveBeenCalledTimes(2);
  });

  it("passes other errors on", async () => {
    const checkout = vi.fn<() => Promise<string>>().mockRejectedValue(new Error("pathspec"));
    await expect(checkoutTakingOver("/repo", "feat/a", checkout)).rejects.toThrow("pathspec");
    expect(mocks.invoke).not.toHaveBeenCalled();
  });
});
