import { toast } from "sonner";
import type { GitBranch } from "./types";

const CHECKED_OUT_AT = /already (?:checked out|used by worktree) at '([^']+)'/;

/** The worktree that git named when it refused a checkout, if that was the reason. */
export function worktreeFromCheckoutError(message: string): string | null {
  return CHECKED_OUT_AT.exec(message)?.[1] ?? null;
}

export function branchWorktree(branches: GitBranch[], branchName: string): string | null {
  return branches.find((branch) => branch.name === branchName)?.worktree_path ?? null;
}

/** A branch can be checked out in one worktree only, so offer to open that worktree instead. */
export function offerBranchWorktree(branchName: string, worktreePath: string): void {
  toast.info(`${branchName} is checked out in another worktree`, {
    description: worktreePath,
    action: {
      label: "Open worktree",
      onClick: () => {
        void import("@/shared/hooks/useFileExplorer").then(({ selectRootFolder }) =>
          selectRootFolder(worktreePath),
        );
      },
    },
  });
}
