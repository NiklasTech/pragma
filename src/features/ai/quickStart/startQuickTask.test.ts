import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({ openLayoutPreset: vi.fn(), createWorktree: vi.fn() }));

vi.mock("../panes/openLayoutPreset", () => ({ openLayoutPreset: mocks.openLayoutPreset }));
vi.mock("sonner", () => ({ toast: { loading: vi.fn(), dismiss: vi.fn(), error: vi.fn() } }));
vi.mock("../worktree/create", () => ({ createWorktreeEnvironment: mocks.createWorktree }));

import type { PresetNode, PresetPane } from "../panes/layoutPresets";
import { startQuickTask } from "./startQuickTask";

const agent: PresetPane = { type: "pane", start: "cli", cliProviderId: "claude" };
const shell: PresetPane = { type: "pane", start: "shell" };

function row(...children: PresetNode[]): PresetNode {
  return { type: "split", direction: "horizontal", sizes: children.map(() => 1), children };
}

/** Where each pane would run, in order. */
async function environments(layout: PresetNode, where: "worktree" | "here", panes: PresetPane[]) {
  await startQuickTask({ rootPath: "/repo", task: "Fix it", tabTitle: "Fix", layout, where });
  const { environmentOf } = mocks.openLayoutPreset.mock.calls[0][2];
  const found: unknown[] = [];
  for (const pane of panes) found.push(await environmentOf(pane));
  return found;
}

const worktree = (id: string) => ({
  sameEnvironmentAs: { environment: "worktree", environmentId: id },
});

describe("startQuickTask", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    let count = 0;
    mocks.createWorktree.mockImplementation(async () => ({
      id: `wt-${++count}`,
      setupStatus: "ready",
      setupLog: "",
    }));
  });

  it("lets a single agent share its worktree with the terminals", async () => {
    expect(await environments(row(agent, shell), "worktree", [agent, shell])).toEqual([
      worktree("wt-1"),
      worktree("wt-1"),
    ]);
    expect(mocks.createWorktree).toHaveBeenCalledTimes(1);
  });

  it("gives several agents a worktree each and leaves the terminals in the folder", async () => {
    const found = await environments(row(shell, agent, agent), "worktree", [shell, agent, agent]);
    expect(found).toEqual([{ environment: "checkout" }, worktree("wt-1"), worktree("wt-2")]);
    expect(mocks.createWorktree).toHaveBeenCalledWith("/repo", undefined, "Fix it");
  });

  it("creates no worktree for a start in the folder", async () => {
    expect(await environments(row(agent, agent), "here", [agent])).toEqual([
      { environment: "checkout" },
    ]);
    expect(mocks.createWorktree).not.toHaveBeenCalled();
  });
});
