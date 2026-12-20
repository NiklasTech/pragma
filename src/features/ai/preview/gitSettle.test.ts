import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createGitSettle } from "./gitSettle";

describe("createGitSettle", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("runs a file change once git stayed quiet", () => {
    const settle = createGitSettle(1000);
    const run = vi.fn();
    settle.fileChanged("/p", run);
    vi.advanceTimersByTime(999);
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(run).toHaveBeenCalledOnce();
  });

  it("drops a file change that git reports right after", () => {
    const settle = createGitSettle(1000);
    const run = vi.fn();
    settle.fileChanged("/p", run);
    vi.advanceTimersByTime(300);
    settle.gitChanged("/p");
    vi.advanceTimersByTime(2000);
    expect(run).not.toHaveBeenCalled();
  });

  it("drops a file change that follows a git change", () => {
    const settle = createGitSettle(1000);
    const run = vi.fn();
    settle.gitChanged("/p");
    vi.advanceTimersByTime(500);
    settle.fileChanged("/p", run);
    vi.advanceTimersByTime(2000);
    expect(run).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1000);
    settle.fileChanged("/p", run);
    vi.advanceTimersByTime(1000);
    expect(run).toHaveBeenCalledOnce();
  });

  it("keeps roots apart and only runs the latest change of a root", () => {
    const settle = createGitSettle(1000);
    const first = vi.fn();
    const latest = vi.fn();
    const other = vi.fn();
    settle.fileChanged("/p", first);
    settle.fileChanged("/p", latest);
    settle.fileChanged("/wt", other);
    settle.gitChanged("/wt");
    vi.advanceTimersByTime(1000);
    expect(first).not.toHaveBeenCalled();
    expect(latest).toHaveBeenCalledOnce();
    expect(other).not.toHaveBeenCalled();
  });

  it("runs nothing after dispose", () => {
    const settle = createGitSettle(1000);
    const run = vi.fn();
    settle.fileChanged("/p", run);
    settle.dispose();
    vi.advanceTimersByTime(1000);
    expect(run).not.toHaveBeenCalled();
  });
});
