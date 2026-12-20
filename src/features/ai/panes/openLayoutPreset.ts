import { toast } from "sonner";

import { isHtmlPath } from "@/features/live-server/pageUrl";
import { servePage } from "@/features/live-server/openLive";
import { errorText } from "@/shared/lib/errorText";
import { getWorkspaceName } from "@/shared/lib/workspaceName";
import { useAIStore } from "@/shared/stores/ai";
import { findRepository, useOpenRepositoriesStore } from "@/shared/stores/openRepositories";
import { findSpaceByFolder } from "@/shared/stores/spaces/model";

import { useBrowserHistoryStore } from "../browser/history";
import { deliverTerminalPrompt } from "../children/terminalPrompt";
import type { StartSessionRequest } from "../sessions/start";
import { createShellSession } from "../terminal/shell";
import { resolveAgentView } from "./agentView";
import { sendChatTasks, type ChatTask } from "./chatTasks";
import { createAgentSession } from "./launch";
import {
  buildLayout,
  type CliPane,
  type LayoutPreset,
  type PresetPane,
  type ShellPane,
} from "./layoutPresets";
import { replaceLeaf, createPreviewLeaf } from "./operations";
import { useAgentsPanesStore } from "./store";

export type PaneEnvironment = Pick<StartSessionRequest, "environment" | "sameEnvironmentAs">;

export interface OpenLayoutOptions {
  /** The tab's title; defaults to the preset's name. */
  tabName?: string;
  /** Where a shell or CLI runs; unset follows the project setting. */
  environmentOf?: (pane: ShellPane | CliPane) => PaneEnvironment | Promise<PaneEnvironment>;
  /** Given to every coding CLI of the layout once it is ready. */
  task?: string;
}

function fileIn(rootPath: string, path: string): string {
  return path ? `${rootPath.replace(/[\\/]+$/, "")}/${path}` : rootPath;
}

/** Opens the other repositories a layout uses and stays in the current one. */
function openRepositoriesOf(panes: readonly PresetPane[], rootPath: string): void {
  const repositories = useOpenRepositoriesStore.getState();
  const missing = new Set(
    panes.flatMap((pane) =>
      "rootPath" in pane && pane.rootPath && !findRepository(repositories.paths, pane.rootPath)
        ? [pane.rootPath]
        : [],
    ),
  );
  for (const path of missing) repositories.add(path);
  if (missing.size > 0) repositories.activate(rootPath);
}

/** Opens a layout as a new agents tab, starts what its panes run and focuses the first CLI. */
export async function openLayoutPreset(
  rootPath: string,
  preset: LayoutPreset,
  options: OpenLayoutOptions = {},
): Promise<void> {
  const { root, starts } = buildLayout(preset.layout);
  openRepositoriesOf(
    starts.map((start) => start.pane),
    rootPath,
  );
  const repositories = useOpenRepositoriesStore.getState();
  const space = findSpaceByFolder(repositories.spaces, rootPath);
  if (!space) return;
  const tabId = repositories.addTab(space.id, options.tabName ?? preset.name, "agents");
  if (!tabId) return;

  // Previews need no start, so they stand in the layout from the beginning.
  const withPreviews = starts.reduce(
    (tree, { leafId, pane }) =>
      pane.start === "preview" && pane.path
        ? replaceLeaf(
            tree,
            leafId,
            createPreviewLeaf(fileIn(pane.rootPath ?? rootPath, pane.path), leafId),
          )
        : tree,
    root as Parameters<typeof replaceLeaf>[0],
  );
  const panes = useAgentsPanesStore.getState();
  panes.placeLayout(tabId, withPreviews);

  const task = options.task?.trim();
  const chatTasks: ChatTask[] = [];

  // Panes of other repositories stay out of this one's worktrees.
  const environmentOf = (pane: ShellPane | CliPane, home: string) =>
    home === rootPath ? options.environmentOf?.(pane) : undefined;

  const startShell = async (leafId: string, pane: ShellPane) => {
    const home = pane.rootPath ?? rootPath;
    const session = await createShellSession(home, {
      activate: false,
      environment: await environmentOf(pane, home),
      title: pane.name,
    });
    panes.assignSession(rootPath, leafId, session.id, home);
    if (pane.command) deliverTerminalPrompt(session.id, pane.command);
  };

  const startCli = async (leafId: string, pane: CliPane) => {
    const manifest = useAIStore
      .getState()
      .cliManifests.find((item) => item.id === pane.cliProviderId);
    if (!manifest) throw new Error(`Pragma does not know the CLI "${pane.cliProviderId}"`);
    const home = pane.rootPath ?? rootPath;
    const view = resolveAgentView(manifest, pane.view ?? "terminal");
    const session = await createAgentSession(home, manifest, view, {
      activate: false,
      environment: await environmentOf(pane, home),
      accountDir: pane.cliAccountDir,
      // A CLI started for a task is named after it, as its tab is.
      title: pane.name ?? (task ? options.tabName : undefined),
    });
    panes.assignSession(rootPath, leafId, session.id, home);
    if (!task) return;
    if (view === "chat") chatTasks.push({ sessionId: session.id, prompt: task });
    else deliverTerminalPrompt(session.id, task);
  };

  for (const { leafId, pane } of starts) {
    try {
      if (pane.start === "shell") await startShell(leafId, pane);
      else if (pane.start === "cli") await startCli(leafId, pane);
      else if (pane.start === "browser") {
        useBrowserHistoryStore.getState().navigate(leafId, pane.url);
      } else if (pane.start === "live") {
        const home = pane.rootPath ?? rootPath;
        const url = await servePage(fileIn(home, pane.path), !isHtmlPath(pane.path), home);
        useBrowserHistoryStore.getState().navigate(leafId, url);
      }
    } catch (err) {
      const where =
        "rootPath" in pane && pane.rootPath ? ` in ${getWorkspaceName(pane.rootPath)}` : "";
      toast.error(`Could not start a pane of the layout${where}: ${errorText(err)}`);
    }
  }
  // Each started pane took the focus; it belongs to the agent, whose chat sends the task.
  const agent = starts.find(({ pane }) => pane.start === "cli");
  if (agent) panes.focusLeaf(rootPath, agent.leafId);
  await sendChatTasks(rootPath, chatTasks);
}
