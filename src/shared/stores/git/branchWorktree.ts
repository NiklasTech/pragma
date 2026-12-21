import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { errorText } from "@/shared/lib/errorText";
import type { GitBranch } from "./types";

const CHECKED_OUT_AT = /already (?:checked out|used by worktree) at '([^']+)'/;

/** The worktree that git named when it refused a checkout, if that was the reason. */
export function worktreeFromCheckoutError(message: string): string | null {
  return CHECKED_OUT_AT.exec(message)?.[1] ?? null;
}

export function branchWorktree(branches: GitBranch[], branchName: string): string | null {
  return branches.find((branch) => branch.name === branchName)?.worktree_path ?? null;
}

/** Mirrors `BranchRelease` in `src-tauri/src/modules/git/operations/branch_release.rs`. */
type BranchRelease =
  | { outcome: "free" }
  | { outcome: "detached"; worktreePath: string }
  | { outcome: "dirty"; worktreePath: string };

let hasLiveSession: (worktreePath: string) => boolean = () => false;

/** Set at startup by the agents, which know what runs in a worktree. */
export function setLiveSessionCheck(check: (worktreePath: string) => boolean): void {
  hasLiveSession = check;
}

/** Opens the worktree that keeps the branch, and says why the branch stayed there. */
function openBranchWorktree(branchName: string, worktreePath: string, reason: string): void {
  toast.info(`Opened the worktree that has ${branchName}`, {
    description: `${reason}: ${worktreePath}`,
  });
  void import("@/shared/lib/rootFolder").then(({ selectRootFolder }) =>
    selectRootFolder(worktreePath),
  );
}

/**
 * Makes a branch that another worktree holds available here. A worktree with a running agent or
 * uncommitted work keeps it and opens instead; returns whether the checkout here can go on.
 */
export async function takeOverBranch(
  repoPath: string,
  branchName: string,
  worktreePath: string,
): Promise<boolean> {
  if (hasLiveSession(worktreePath)) {
    openBranchWorktree(branchName, worktreePath, "An agent is running there");
    return false;
  }
  const release = await invoke<BranchRelease>("git_release_branch", { repoPath, branchName });
  if (release.outcome === "dirty") {
    openBranchWorktree(branchName, release.worktreePath, "It has uncommitted changes");
    return false;
  }
  return true;
}

/**
 * Runs a checkout; when git still names a worktree that holds the branch (the branch list was
 * stale), takes the branch over and runs it once more. Returns null when the branch stayed there.
 */
export async function checkoutTakingOver<T>(
  repoPath: string,
  branchName: string,
  checkout: () => Promise<T>,
): Promise<T | null> {
  try {
    return await checkout();
  } catch (err) {
    const elsewhere = worktreeFromCheckoutError(errorText(err));
    if (!elsewhere) throw err;
    if (!(await takeOverBranch(repoPath, branchName, elsewhere))) return null;
    return checkout();
  }
}
