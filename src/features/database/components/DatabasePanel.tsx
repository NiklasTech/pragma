import { useCallback, useEffect, useMemo, useState } from "react";
import { open as pickFile } from "@tauri-apps/plugin-dialog";
import { ArrowClockwise, Database, Plus } from "@phosphor-icons/react";

import { PanelEmptyState } from "@/shared/components/PanelEmptyState";
import type { ActionMenuSpec } from "@/shared/components/ui/action-menu";
import { Button } from "@/shared/components/ui/button";
import { IconButton } from "@/shared/components/ui/icon-button";
import { Input } from "@/shared/components/ui/input";
import { InputDialog } from "@/shared/components/ui/input-dialog";
import { copyToClipboard } from "@/shared/lib/clipboard";
import { useEditorStore } from "@/shared/stores/editor";
import { useFileExplorerStore } from "@/shared/stores/fileExplorer";

import { databaseApi } from "../api";
import { useConnectionsStore } from "../connections";
import { useLiveDatabases } from "../live";
import {
  closeDatabase,
  openConsole,
  openNewConsole,
  openTable,
  removeConsole,
  removeDatabase,
} from "../openDatabase";
import { quoteName } from "../quoteName";
import { useTableViews } from "../tableViews";
import { treeRows, type TreeRow } from "../treeRows";
import { DatabaseTree } from "./DatabaseTree";

interface Rename {
  title: string;
  name: string;
  apply: (name: string) => void;
}

/** The Databases view: the project's databases, and files in the project that could be opened. */
export function DatabasePanel() {
  const rootPath = useFileExplorerStore((s) => s.rootPath);
  const all = useConnectionsStore((s) => s.connections);
  const consoles = useConnectionsStore((s) => s.consoles);
  const live = useLiveDatabases((s) => s.byId);
  const activeTab = useEditorStore((s) => s.tabs.find((tab) => tab.id === s.activeTabId));
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const [search, setSearch] = useState("");
  const [found, setFound] = useState<string[]>([]);
  const [rename, setRename] = useState<Rename | null>(null);

  const connections = useMemo(
    () => all.filter((item) => item.rootPath === rootPath),
    [all, rootPath],
  );
  const known = new Set(connections.map((item) => item.target.path));
  const suggestions = found.filter((path) => !known.has(path));

  const look = useCallback(() => {
    if (!rootPath) return;
    databaseApi
      .findFiles(rootPath)
      .then(setFound)
      .catch(() => setFound([]));
  }, [rootPath]);

  useEffect(() => {
    setFound([]);
    look();
  }, [look]);

  const setRowOpen = (key: string, isOpen: boolean) =>
    setOpen((current) => {
      const next = new Set(current);
      if (isOpen) next.add(key);
      else next.delete(key);
      return next;
    });

  const add = (path: string) => {
    if (!rootPath) return;
    const connection = useConnectionsStore.getState().addSqlite(rootPath, path);
    setRowOpen(connection.id, true);
    void useLiveDatabases.getState().open(connection.id);
  };

  const choose = async () => {
    const path = await pickFile({
      title: "Open SQLite database",
      defaultPath: rootPath ?? undefined,
      filters: [
        { name: "SQLite", extensions: ["db", "sqlite", "sqlite3", "db3"] },
        { name: "All files", extensions: ["*"] },
      ],
    });
    if (typeof path === "string") add(path);
  };

  const toggle = (row: TreeRow) => {
    if (row.kind === "group") setRowOpen(`closed:${row.key}`, row.open);
    else if (row.kind === "connection") {
      setRowOpen(row.key, !row.open);
      if (!row.open) void useLiveDatabases.getState().open(row.connection.id);
    } else if (row.kind === "table") setRowOpen(row.key, !row.open);
  };

  const menuFor = (row: TreeRow): ActionMenuSpec | null => {
    if (row.kind === "connection") {
      const { connection } = row;
      const { id, target } = connection;
      const isLive = live[id]?.state === "open";
      return {
        head: target.path,
        tone: isLive ? "done" : "idle",
        groups: [
          {
            items: [
              { key: "q", label: "new console", onSelect: () => openNewConsole(id) },
              {
                key: "r",
                label: "refresh",
                onSelect: () => void useLiveDatabases.getState().refresh(id),
              },
            ],
          },
          {
            items: [
              {
                key: "o",
                label: target.readOnly ? "allow changes" : "make read-only",
                onSelect: () => {
                  useConnectionsStore
                    .getState()
                    .update(id, { target: { ...target, readOnly: !target.readOnly } });
                  if (isLive) void useLiveDatabases.getState().reconnect(id);
                },
              },
              {
                key: "n",
                label: "rename",
                onSelect: () =>
                  setRename({
                    title: "Rename database",
                    name: connection.name,
                    apply: (name) => useConnectionsStore.getState().update(id, { name }),
                  }),
              },
              { key: "c", label: "copy path", onSelect: () => void copyToClipboard(target.path) },
            ],
          },
          {
            items: [
              {
                key: "d",
                label: "disconnect",
                disabled: !isLive,
                onSelect: () => {
                  setRowOpen(id, false);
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
    if (row.kind === "table") {
      const { connectionId, table } = row;
      const show = (section: "structure" | "ddl") => {
        openTable(connectionId, table.name);
        useTableViews.getState().change(`database:${connectionId}:${table.name}`, { section });
      };
      return {
        head: table.name,
        groups: [
          {
            items: [
              { key: "o", label: "open", onSelect: () => openTable(connectionId, table.name) },
              { key: "s", label: "show structure", onSelect: () => show("structure") },
              { key: "d", label: "show DDL", onSelect: () => show("ddl") },
              {
                key: "q",
                label: "query in a console",
                onSelect: () =>
                  openNewConsole(
                    connectionId,
                    `SELECT *\nFROM ${quoteName(table.name)}\nLIMIT 100;\n`,
                  ),
              },
              { key: "c", label: "copy name", onSelect: () => void copyToClipboard(table.name) },
            ],
          },
        ],
      };
    }
    if (row.kind === "console") {
      const { console } = row;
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
                  setRename({
                    title: "Rename console",
                    name: console.name,
                    apply: (name) => {
                      useConnectionsStore.getState().updateConsole(console.id, { name });
                      useEditorStore.setState((state) => ({
                        tabs: state.tabs.map((tab) =>
                          tab.kind === "database" && tab.target === console.id
                            ? { ...tab, name }
                            : tab,
                        ),
                      }));
                    },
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
    return null;
  };

  const rows = treeRows({ connections, consoles, live, open, search });
  const activeKey =
    activeTab?.kind !== "database"
      ? null
      : (rows.find((row) =>
          activeTab.view === "console"
            ? row.kind === "console" && row.console.id === activeTab.target
            : row.kind === "table" &&
              row.connectionId === activeTab.connectionId &&
              row.table.name === activeTab.target,
        )?.key ?? null);

  if (!rootPath) {
    return (
      <PanelEmptyState
        icon={Database}
        title="No project open"
        description="Open a folder to work with its databases."
      />
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-0.5 pr-1.5 pl-2">
        <div className="min-w-0 flex-1 pr-1">
          {connections.length > 0 && (
            <Input
              aria-label="Search tables"
              placeholder="Search tables"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="h-7 text-ui-xs"
            />
          )}
        </div>
        <IconButton
          icon={ArrowClockwise}
          label="Look for databases again"
          size="sm"
          onClick={look}
        />
        <IconButton icon={Plus} label="Open SQLite file" size="sm" onClick={() => void choose()} />
      </div>
      {connections.length > 0 ? (
        <DatabaseTree rows={rows} activeKey={activeKey} onToggle={toggle} menuFor={menuFor} />
      ) : (
        suggestions.length === 0 && (
          <PanelEmptyState
            icon={Database}
            title="No databases yet"
            description="Open a SQLite file to browse its tables and run queries."
          >
            <Button variant="outline" size="sm" onClick={() => void choose()}>
              Open SQLite file
            </Button>
          </PanelEmptyState>
        )
      )}
      {suggestions.length > 0 && (
        <div className="max-h-48 shrink-0 overflow-y-auto border-t border-border-subtle px-1.5 py-1.5">
          <h3 className="px-1.5 pb-1 text-ui-2xs text-fg-subtle">Found in this project</h3>
          {suggestions.map((path) => (
            <Button
              key={path}
              variant="ghost"
              title={path}
              onClick={() => add(path)}
              className="h-6.5 w-full justify-start gap-1.5 px-1.5 font-mono text-ui-xs font-normal"
            >
              <Plus size={12} className="shrink-0" />
              <span className="truncate">{path.slice(rootPath.length + 1)}</span>
            </Button>
          ))}
        </div>
      )}
      <InputDialog
        open={rename !== null}
        onOpenChange={(isOpen) => !isOpen && setRename(null)}
        title={rename?.title ?? ""}
        label="Name"
        defaultValue={rename?.name}
        confirmLabel="Rename"
        onConfirm={(name) => {
          if (name.trim()) rename?.apply(name.trim());
          setRename(null);
        }}
      />
    </div>
  );
}
