import { useCallback, useEffect, useMemo, useState } from "react";
import { open as pickFile } from "@tauri-apps/plugin-dialog";
import { ArrowClockwise, Database, Plus } from "@phosphor-icons/react";

import { PanelEmptyState } from "@/shared/components/PanelEmptyState";
import { Button } from "@/shared/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/shared/components/ui/dropdown-menu";
import { ICON_SIZE, IconButton } from "@/shared/components/ui/icon-button";
import { Input } from "@/shared/components/ui/input";
import { InputDialog } from "@/shared/components/ui/input-dialog";
import { useEditorStore } from "@/shared/stores/editor";
import { useFileExplorerStore } from "@/shared/stores/fileExplorer";

import { databaseApi } from "../api";
import { useConnectionsStore } from "../connections";
import { describeTarget } from "../engines";
import { useLiveDatabases } from "../live";
import { treeMenu, type Rename } from "../treeMenu";
import { treeRows, type TreeRow } from "../treeRows";
import { ConnectionDialog, newServer, type ConnectionDraft } from "./ConnectionDialog";
import { DatabaseTree } from "./DatabaseTree";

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
  const [draft, setDraft] = useState<ConnectionDraft | null>(null);

  const connections = useMemo(
    () => all.filter((item) => item.rootPath === rootPath),
    [all, rootPath],
  );
  const known = new Set(connections.map((item) => describeTarget(item.target)));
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
    if (row.kind === "group" || row.kind === "schema") setRowOpen(`closed:${row.key}`, row.open);
    else if (row.kind === "connection") {
      setRowOpen(row.key, !row.open);
      if (!row.open) void useLiveDatabases.getState().open(row.connection.id);
    } else if (row.kind === "table") setRowOpen(row.key, !row.open);
  };

  const menuFor = (row: TreeRow) =>
    treeMenu(row, {
      rename: setRename,
      edit: (connection) => setDraft({ connection, password: null, isNew: false }),
      collapse: (key) => setRowOpen(key, false),
    });

  const rows = treeRows({ connections, consoles, live, open, search });
  const activeKey =
    activeTab?.kind !== "database"
      ? null
      : (rows.find((row) =>
          activeTab.view === "console"
            ? row.kind === "console" && row.console.id === activeTab.target
            : row.kind === "table" &&
              row.connection.id === activeTab.connectionId &&
              row.schema === (activeTab.schema ?? "main") &&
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
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button variant="ghost" size="icon-sm" aria-label="Add database" title="Add database">
                <Plus size={ICON_SIZE.sm} />
              </Button>
            }
          />
          <DropdownMenuContent align="end" className="min-w-[190px]">
            <DropdownMenuItem onClick={() => void choose()}>SQLite file...</DropdownMenuItem>
            <DropdownMenuItem onClick={() => setDraft(newServer(rootPath, "postgres"))}>
              PostgreSQL...
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setDraft(newServer(rootPath, "mysql"))}>
              MySQL or MariaDB...
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {connections.length > 0 ? (
        <DatabaseTree rows={rows} activeKey={activeKey} onToggle={toggle} menuFor={menuFor} />
      ) : (
        suggestions.length === 0 && (
          <PanelEmptyState
            icon={Database}
            title="No databases yet"
            description="Open a SQLite file or connect to a server to browse tables and run queries."
          >
            <Button variant="outline" size="sm" onClick={() => void choose()}>
              Open SQLite file
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setDraft(newServer(rootPath, "postgres"))}
            >
              Connect to server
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
      {draft && (
        <ConnectionDialog
          draft={draft}
          onClose={() => setDraft(null)}
          onSaved={(connectionId) => {
            setDraft(null);
            setRowOpen(connectionId, true);
            void useLiveDatabases.getState().reconnect(connectionId);
          }}
        />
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
