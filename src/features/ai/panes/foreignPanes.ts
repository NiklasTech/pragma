import { useAIStore } from "@/shared/stores/ai";
import { useFileExplorerStore } from "@/shared/stores/fileExplorer";
import { useOpenRepositoriesStore } from "@/shared/stores/openRepositories";
import { TAB_NAMES, type Space } from "@/shared/stores/spaces/model";

import { useAgentStatesStore } from "../state/agentStates";
import { getTerminalEntryStatus } from "../terminal/runner";
import { autoLayout, collectLeaves } from "./layout";
import { countLeaves, createLeaf, MAX_PANES } from "./operations";
import { paneTreeKey, useAgentsPanesStore, type PaneTreeEntry } from "./store";

/** The repository whose tab is on screen; panes of other repositories can sit in it. */
export function paneTabRoot(): string {
  return useFileExplorerStore.getState().rootPath ?? "default";
}

/** Whether the pane of another repository stays: until that closes, or its session is deleted. */
export function keepsForeignPane(
  sessionRoot: string,
  sessionId: string,
  openRoots: readonly string[],
  loadedRoots: readonly string[],
  sessionIds: ReadonlySet<string>,
): boolean {
  if (!openRoots.includes(sessionRoot)) return false;
  return !loadedRoots.includes(sessionRoot) || sessionIds.has(sessionId);
}

/** Where a space shows a session, the tab in front first. */
export function findPaneInSpace(
  space: Space,
  trees: Readonly<Record<string, PaneTreeEntry>>,
  sessionId: string,
): { tabId: string; leafId: string } | null {
  const tabs = [...space.tabs].sort(
    (a, b) => Number(b.id === space.activeTabId) - Number(a.id === space.activeTabId),
  );
  for (const tab of tabs) {
    const leaf = collectLeaves(trees[tab.id]?.root ?? null).find(
      (item) => item.sessionId === sessionId,
    );
    if (leaf) return { tabId: tab.id, leafId: leaf.id };
  }
  return null;
}

/** Brings a session to the front that a tab of the active space already shows. */
export function focusInActiveSpace(sessionId: string): boolean {
  const { spaces, activeSpaceId, activateTab } = useOpenRepositoriesStore.getState();
  const space = spaces.find((item) => item.id === activeSpaceId);
  const pane = space && findPaneInSpace(space, useAgentsPanesStore.getState().trees, sessionId);
  if (!pane) return false;
  activateTab(space.id, pane.tabId);
  useAgentsPanesStore.getState().focusLeaf(paneTabRoot(), pane.leafId);
  return true;
}

/** Adds a session of any repository to the tab on screen; false when the tab is full. */
export function showInThisTab(sessionId: string, sessionRoot: string): boolean {
  const root = paneTabRoot();
  const panes = useAgentsPanesStore.getState();
  if (countLeaves(panes.trees[paneTreeKey(root)]?.root ?? null) >= MAX_PANES) return false;
  panes.openSession(root, sessionId, sessionRoot);
  return true;
}

export const ALL_AGENTS_TAB = "All agents";

interface RunningSession {
  id: string;
  rootPath: string;
}

/** Running sessions of every repository, grouped by repository in the order of the bar. */
export function runningEverywhere(
  sessions: readonly (RunningSession & { archived?: boolean; parentId?: string })[],
  openRoots: readonly string[],
  isRunning: (sessionId: string) => boolean,
): RunningSession[] {
  return openRoots.flatMap((root) =>
    sessions.filter(
      (session) =>
        session.rootPath === root &&
        !session.archived &&
        !session.parentId &&
        isRunning(session.id),
    ),
  );
}

/**
 * Opens a tab with everything that runs in any repository, or fills the one from last time again.
 * Returns how many run and how many of them fit.
 */
export function showAllRunning(): { running: number; shown: number } {
  const repositories = useOpenRepositoriesStore.getState();
  const space = repositories.spaces.find((item) => item.id === repositories.activeSpaceId);
  const states = useAgentStatesStore.getState().entries;
  const sessions = runningEverywhere(
    useAIStore.getState().chatSessions,
    repositories.paths,
    (id) =>
      getTerminalEntryStatus(id) === "running" ||
      states[id]?.state === "working" ||
      states[id]?.state === "needs-you",
  );
  if (!space || sessions.length === 0) return { running: 0, shown: 0 };
  const existing = space.tabs.find(
    (tab) => tab.kind === "agents" && tab.name === ALL_AGENTS_TAB,
  )?.id;
  const tabId = existing ?? repositories.addTab(space.id, ALL_AGENTS_TAB, "agents");
  if (!tabId) return { running: sessions.length, shown: 0 };
  const root = paneTabRoot();
  const shown = sessions.slice(0, MAX_PANES);
  useAgentsPanesStore
    .getState()
    .placeLayout(
      tabId,
      autoLayout(
        shown.map((session) =>
          createLeaf(
            session.id,
            undefined,
            session.rootPath === root ? undefined : session.rootPath,
          ),
        ),
      ),
    );
  useOpenRepositoriesStore.getState().activateTab(space.id, tabId);
  return { running: sessions.length, shown: shown.length };
}

/** The name for the next agents tab of a space. */
export function nextAgentsTabName(space: Space): string {
  const count = space.tabs.filter((tab) => tab.kind === "agents").length;
  return `${TAB_NAMES.agents} ${count + 1}`;
}
