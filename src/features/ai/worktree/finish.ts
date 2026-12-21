import { invoke } from "@tauri-apps/api/core";

import { useLayoutStore } from "@/shared/layout/store";
import { useUiModeStore } from "@/shared/mode";
import type { ChatMessage, WorkEnvironment } from "@/shared/stores/ai";
import { useGitStore } from "@/shared/stores/git";
import type { GhCliStatus } from "@/shared/stores/github";

export type SessionMergeStrategy = "merge" | "merge-commit" | "rebase";

export type FinishAction = SessionMergeStrategy | "pull-request";

export interface SessionMergeResult {
  target: string;
  completed: boolean;
  conflicts: string[];
  rebase_conflicts: boolean;
}

/** The branch of another session's worktree this worktree branched from, if that worktree still exists. */
export function parentMergeTarget(
  worktree: WorkEnvironment,
  environments: readonly WorkEnvironment[],
): string | undefined {
  const base = worktree.baseBranch;
  if (!base || base === worktree.branch) return undefined;
  const parent = environments.find(
    (environment) => environment.kind === "worktree" && environment.branch === base,
  );
  return parent ? base : undefined;
}

/** Merges into `targetBranch` inside its worktree, or into the checkout's current branch. */
export function finishSessionMerge(
  rootPath: string,
  worktree: WorkEnvironment,
  strategy: SessionMergeStrategy,
  targetBranch?: string,
): Promise<SessionMergeResult> {
  return invoke<SessionMergeResult>("git_session_finish_merge", {
    repoPath: rootPath,
    worktreePath: worktree.path,
    branch: worktree.branch,
    strategy,
    targetBranch: targetBranch ?? null,
  });
}

/** Commits uncommitted worktree changes first; false when the commit prompt is cancelled. */
export async function commitBeforeFinish(
  rootPath: string,
  worktree: WorkEnvironment,
  defaultMessage: string,
  promptMessage: (defaultMessage: string) => Promise<string | null>,
): Promise<boolean> {
  if (!(await invoke<boolean>("git_session_worktree_dirty", { path: worktree.path }))) return true;
  const message = await promptMessage(defaultMessage);
  if (message === null) return false;
  await invoke("git_session_commit_all", {
    repoPath: rootPath,
    worktreePath: worktree.path,
    branch: worktree.branch,
    message,
  });
  return true;
}

export function pushSessionBranch(rootPath: string, worktree: WorkEnvironment): Promise<void> {
  return invoke("git_session_push_branch", {
    repoPath: rootPath,
    worktreePath: worktree.path,
    branch: worktree.branch,
  });
}

const ghReady = new Map<string, Promise<boolean>>();

/** Whether `gh` is installed and authenticated, checked once per repository. */
export function isGhReady(rootPath: string): Promise<boolean> {
  let ready = ghReady.get(rootPath);
  if (!ready) {
    ready = invoke<GhCliStatus>("gh_cli_status", { repoPath: rootPath })
      .then((status) => status.installed && status.authenticated)
      .catch(() => false);
    ghReady.set(rootPath, ready);
  }
  return ready;
}

/** Shows the checkout's conflicts in the editor's conflict dialog. */
export async function openCheckoutConflicts(rootPath: string): Promise<void> {
  useUiModeStore.getState().setUiMode("editor");
  const layout = useLayoutStore.getState();
  if (layout.sidebar.collapsed) layout.setSidebarCollapsed(false);
  if (layout.sidebar.tab !== "git-status") layout.setSidebarTab("git-status");
  const git = useGitStore.getState();
  if (git.repoPath !== rootPath) return;
  await git.refreshAll();
  await git.focusConflicts();
}

/** The task notes, or the session's first prompt. */
export function pullRequestBody(
  taskNotes: string | null,
  messages: readonly ChatMessage[],
): string {
  const notes = taskNotes?.trim();
  if (notes) return notes;
  return messages.find((message) => message.role === "user")?.content.trim() ?? "";
}
