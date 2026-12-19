import { toast } from "sonner";

import { errorText } from "@/shared/lib/errorText";
import { useEditorStore, type DatabaseTab } from "@/shared/stores/editor";

import { databaseApi } from "./api";
import { useConnectionsStore, type SqlConsole } from "./connections";
import { useConsoleRuns } from "./consoleRuns";
import { useLiveDatabases } from "./live";
import { useTableViews } from "./tableViews";

const EXTENSIONS = /\.(db|db3|sqlite|sqlite3)$/i;

export function isDatabasePath(path: string): boolean {
  return EXTENSIONS.test(path);
}

export function openDatabaseTab(tab: DatabaseTab, panelId: string | null): void {
  useEditorStore.setState((state) => {
    const activeTabIds = panelId
      ? { ...state.activeTabIds, [panelId]: tab.id }
      : state.activeTabIds;
    if (state.tabs.some((item) => item.id === tab.id)) return { activeTabId: tab.id, activeTabIds };
    return {
      tabs: [...state.tabs, tab],
      tabStates: [
        ...state.tabStates,
        { tabId: tab.id, cursor: { line: 0, column: 0 }, scrollTop: 0 },
      ],
      activeTabId: tab.id,
      activeTabIds,
    };
  });
}

const lastPanel = () => useEditorStore.getState().lastFocusedPanelId;

export function tableTabId(connectionId: string, schema: string, table: string): string {
  return `database:${connectionId}:${schema}:${table}`;
}

export function openTable(
  connectionId: string,
  schema: string,
  table: string,
  panelId = lastPanel(),
): void {
  openDatabaseTab(
    {
      id: tableTabId(connectionId, schema, table),
      kind: "database",
      path: "",
      name: table,
      connectionId,
      view: "table",
      target: table,
      schema,
    },
    panelId,
  );
}

export function openConsole(console: SqlConsole, panelId = lastPanel()): void {
  openDatabaseTab(
    {
      id: `database-console:${console.id}`,
      kind: "database",
      path: "",
      name: console.name,
      connectionId: console.connectionId,
      view: "console",
      target: console.id,
    },
    panelId,
  );
}

export function openNewConsole(connectionId: string, sql?: string): void {
  openConsole(useConnectionsStore.getState().addConsole(connectionId, sql));
}

/** Opens a SQLite file from the project as an overview of its tables. */
export function openSqliteFile(rootPath: string, path: string, panelId = lastPanel()): void {
  const connection = useConnectionsStore.getState().addSqlite(rootPath, path);
  void useLiveDatabases.getState().open(connection.id);
  openDatabaseTab(
    {
      id: `database-overview:${connection.id}`,
      kind: "database",
      path: "",
      name: connection.name,
      connectionId: connection.id,
      view: "overview",
      target: "",
    },
    panelId,
  );
}

/** Closes the connection and its tabs; the connection stays in the list. */
export function closeDatabase(connectionId: string): void {
  closeTabs((tab) => tab.connectionId === connectionId);
  void useLiveDatabases.getState().close(connectionId);
}

export function removeDatabase(connectionId: string): void {
  closeDatabase(connectionId);
  const { connections, remove } = useConnectionsStore.getState();
  const isServer = connections.some(
    (item) => item.id === connectionId && item.target.engine !== "sqlite",
  );
  remove(connectionId);
  if (isServer) {
    databaseApi
      .setPassword(connectionId, null)
      .catch((error: unknown) => toast.error(errorText(error)));
  }
}

export function removeConsole(consoleId: string): void {
  closeTabs((tab) => tab.view === "console" && tab.target === consoleId);
  useConnectionsStore.getState().removeConsole(consoleId);
}

function closeTabs(matches: (tab: DatabaseTab) => boolean): void {
  const { tabs, closeTab } = useEditorStore.getState();
  for (const tab of tabs) if (tab.kind === "database" && matches(tab)) closeTab(tab.id);
}

// A closed tab gives up what it held: a console's connection, a table's filters.
useEditorStore.subscribe((state, previous) => {
  if (state.tabs === previous.tabs) return;
  const open = new Set(state.tabs.map((tab) => tab.id));
  for (const tab of previous.tabs) {
    if (tab.kind !== "database" || open.has(tab.id)) continue;
    if (tab.view === "console") useConsoleRuns.getState().close(tab.connectionId, tab.target);
    else useTableViews.getState().forget(tab.id);
  }
});
