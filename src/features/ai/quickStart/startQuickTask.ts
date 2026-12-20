import { toast } from "sonner";

import { presetStartCounts, type PresetNode } from "../panes/layoutPresets";
import {
  openLayoutPreset,
  type OpenLayoutOptions,
  type PaneEnvironment,
} from "../panes/openLayoutPreset";
import { createWorktreeEnvironment } from "../worktree/create";

export type QuickWhere = "worktree" | "here";

export interface QuickStartRequest {
  rootPath: string;
  task: string;
  tabTitle: string;
  /** The layout with the chosen agent already in place. */
  layout: PresetNode;
  where: QuickWhere;
  /** The branch a new worktree starts from; unset is the checkout's HEAD. */
  baseBranch?: string;
}

async function newWorktree(request: QuickStartRequest, task: string): Promise<PaneEnvironment> {
  const toastId = toast.loading("Creating worktree…");
  const worktree = await createWorktreeEnvironment(
    request.rootPath,
    request.baseBranch,
    task || undefined,
  ).finally(() => toast.dismiss(toastId));
  if (worktree.setupStatus !== "ready") {
    const lastLine = worktree.setupLog.trim().split("\n").pop();
    toast.error("The worktree setup script failed", { description: lastLine || undefined });
  }
  return { sameEnvironmentAs: { environment: "worktree", environmentId: worktree.id } };
}

/**
 * Starts a task: optional worktrees named after it, then the layout as a new tab. A single agent
 * shares its worktree with the terminals beside it; several agents would overwrite each other's
 * work, so each gets its own and the terminals stay in the folder.
 */
export async function startQuickTask(request: QuickStartRequest): Promise<void> {
  const task = request.task.trim();
  const checkout: PaneEnvironment = { environment: "checkout" };
  let environmentOf: OpenLayoutOptions["environmentOf"] = () => checkout;
  if (request.where === "worktree") {
    if (presetStartCounts(request.layout).agents > 1) {
      environmentOf = (pane) => (pane.start === "cli" ? newWorktree(request, task) : checkout);
    } else {
      const shared = await newWorktree(request, task);
      environmentOf = () => shared;
    }
  }
  await openLayoutPreset(
    request.rootPath,
    { id: "quick-start", name: request.tabTitle, layout: request.layout },
    { tabName: request.tabTitle, environmentOf, task },
  );
}
