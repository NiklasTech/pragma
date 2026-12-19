import type { ActionMenuSpec } from "@/shared/components/ui/action-menu";
import { copyToClipboard } from "@/shared/lib/clipboard";
import { useEditorStore } from "@/shared/stores/editor";

import { useConnectionsStore } from "./connections";
import { describeTarget, tableInSql } from "./engines";
import { useLiveDatabases } from "./live";
import {
  closeDatabase,
  openConsole,
  openNewConsole,
  openTable,
  removeConsole,
  removeDatabase,
  tableTabId,
} from "./openDatabase";
import { useTableViews } from "./tableViews";
import type { TreeRow } from "./treeRows";
import type { DatabaseConnection, ServerTarget } from "./types";

export interface Rename {
  title: string;
  name: string;
  apply: (name: string) => void;
}

interface TreeMenuActions {
  rename: (rename: Rename) => void;
  edit: (connection: DatabaseConnection & { target: ServerTarget }) => void;
  collapse: (key: string) => void;
}

const isServer = (
  connection: DatabaseConnection,
): connection is DatabaseConnection & { target: ServerTarget } =>
  connection.target.engine !== "sqlite";

function renameConsole(id: string, name: string): void {
  useConnectionsStore.getState().updateConsole(id, { name });
  useEditorStore.setState((state) => ({
    tabs: state.tabs.map((tab) =>
      tab.kind === "database" && tab.target === id ? { ...tab, name } : tab,
    ),
  }));
}

function connectionMenu(
  { connection }: Extract<TreeRow, { kind: "connection" }>,
  { rename, edit, collapse }: TreeMenuActions,
): ActionMenuSpec {
  const { id, target } = connection;
  const { byId, refresh, reconnect } = useLiveDatabases.getState();
  const isLive = byId[id]?.state === "open";
  const address = describeTarget(target);
  return {
    head: address,
    tone: isLive ? "done" : "idle",
    groups: [
      {
        items: [
          { key: "q", label: "new console", onSelect: () => openNewConsole(id) },
          { key: "r", label: "refresh", onSelect: () => void refresh(id) },
        ],
      },
      {
        items: [
          ...(isServer(connection)
            ? [{ key: "e", label: "edit connection", onSelect: () => edit(connection) }]
            : []),
          {
            key: "o",
            label: target.readOnly ? "allow changes" : "make read-only",
            onSelect: () => {
              useConnectionsStore
                .getState()
                .update(id, { target: { ...target, readOnly: !target.readOnly } });
              if (isLive) void reconnect(id);
            },
          },
          {
            key: "a",
            label: connection.hiddenFromAgents ? "let agents read it" : "hide from agents",
            onSelect: () =>
              useConnectionsStore
                .getState()
                .update(id, { hiddenFromAgents: !connection.hiddenFromAgents }),
          },
          {
            key: "n",
            label: "rename",
            onSelect: () =>
              rename({
                title: "Rename database",
                name: connection.name,
                apply: (name) => useConnectionsStore.getState().update(id, { name }),
              }),
          },
          {
            key: "c",
            label: target.engine === "sqlite" ? "copy path" : "copy address",
            onSelect: () => void copyToClipboard(address),
          },
        ],
      },
      {
        items: [
          {
            key: "d",
            label: "disconnect",
            disabled: !isLive,
            onSelect: () => {
              collapse(id);
              closeDatabase(id);
            },
          },
          {
            key: "x",
            label: "remove from list",
            danger: true,
            onSelect: () => removeDatabase(id),
          },
        ],
      },
    ],
  };
}

function tableMenu({
  connection,
  schema,
  table,
}: Extract<TreeRow, { kind: "table" }>): ActionMenuSpec {
  const { id, target } = connection;
  const open = () => openTable(id, schema, table.name);
  const show = (section: "structure" | "ddl") => {
    open();
    useTableViews.getState().change(tableTabId(id, schema, table.name), { section });
  };
  const name = tableInSql(target, schema, table.name);
  return {
    head: table.name,
    groups: [
      {
        items: [
          { key: "o", label: "open", onSelect: open },
          { key: "s", label: "show structure", onSelect: () => show("structure") },
          { key: "d", label: "show DDL", onSelect: () => show("ddl") },
          {
            key: "q",
            label: "query in a console",
            onSelect: () => openNewConsole(id, `SELECT *\nFROM ${name}\nLIMIT 100;\n`),
          },
          { key: "c", label: "copy name", onSelect: () => void copyToClipboard(table.name) },
        ],
      },
    ],
  };
}

function consoleMenu(
  { console }: Extract<TreeRow, { kind: "console" }>,
  { rename }: TreeMenuActions,
): ActionMenuSpec {
  return {
    head: console.name,
    groups: [
      {
        items: [
          { key: "o", label: "open", onSelect: () => openConsole(console) },
          {
            key: "n",
            label: "rename",
            onSelect: () =>
              rename({
                title: "Rename console",
                name: console.name,
                apply: (name) => renameConsole(console.id, name),
              }),
          },
          {
            key: "x",
            label: "delete",
            danger: true,
            onSelect: () => removeConsole(console.id),
          },
        ],
      },
    ],
  };
}

/** The right-click menu of a row in the Databases view. */
export function treeMenu(row: TreeRow, actions: TreeMenuActions): ActionMenuSpec | null {
  if (row.kind === "connection") return connectionMenu(row, actions);
  if (row.kind === "table") return tableMenu(row);
  if (row.kind === "console") return consoleMenu(row, actions);
  return null;
}
