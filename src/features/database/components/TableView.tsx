import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowClockwise,
  CaretLeft,
  CaretRight,
  Funnel,
  Plus,
  Sidebar,
  Spinner,
  Terminal,
} from "@phosphor-icons/react";
import { open as pickFile } from "@tauri-apps/plugin-dialog";
import { toast } from "sonner";

import { Button } from "@/shared/components/ui/button";
import { IconButton } from "@/shared/components/ui/icon-button";
import { SegmentedControl } from "@/shared/components/ui/segmented-control";
import { errorText } from "@/shared/lib/errorText";

import { databaseApi } from "../api";
import { cellText } from "../cells";
import { ENGINES, tableInSql } from "../engines";
import { findTable, useLiveDatabases } from "../live";
import { openNewConsole, openTable } from "../openDatabase";
import { activeFilters, nextSort, PAGE_SIZE, useTableView, useTableViews } from "../tableViews";
import { exportRows } from "../exportRows";
import type {
  Cell,
  CsvPreview,
  DatabaseConnection,
  ExportFormat,
  TableDetails,
  TablePage,
} from "../types";
import { useTableEdits } from "../edits";
import { lockedReason, useTableEditing } from "../useTableEditing";
import { FilterBar } from "./FilterBar";
import { GridWithValue } from "./GridWithValue";
import type { CellPosition } from "./ResultGrid";
import { ImportDialog } from "./ImportDialog";
import { PendingBar } from "./PendingBar";
import { RowsMenu } from "./RowsMenu";
import { SqlText } from "./SqlText";
import { StructureView } from "./StructureView";
import { Notice } from "./Notice";

interface Loaded {
  page: TablePage;
  offset: number;
  /** Which rows these are; the same after a refresh. */
  part: string;
}

/** A table: its rows in pages, its structure and the SQL that made it. */
export function TableView({
  tabId,
  connection,
  schema,
  tableName,
}: {
  tabId: string;
  connection: DatabaseConnection;
  schema: string;
  tableName: string;
}) {
  const connectionId = connection.id;
  const view = useTableView(tabId);
  const change = useTableViews((s) => s.change);
  const table = useLiveDatabases((s) => findTable(s.byId[connectionId], schema, tableName));
  const refreshSchemas = useLiveDatabases((s) => s.refresh);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [details, setDetails] = useState<TableDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [showFilters, setShowFilters] = useState(view.filters.length > 0);
  const [showValue, setShowValue] = useState(false);
  const [revision, setRevision] = useState(0);

  const { section, offset, sort, filters } = view;
  const applied = useMemo(() => activeFilters(filters), [filters]);

  useEffect(() => {
    if (section !== "data") return;
    let current = true;
    setLoading(true);
    databaseApi
      .rows(connectionId, schema, tableName, { offset, limit: PAGE_SIZE, sort, filters: applied })
      .then((page) => {
        if (!current) return;
        setLoaded({ page, offset, part: JSON.stringify([offset, sort, applied]) });
        setError(null);
      })
      .catch((reason: unknown) => current && setError(errorText(reason)))
      .finally(() => current && setLoading(false));
    return () => {
      current = false;
    };
  }, [connectionId, schema, tableName, section, offset, sort, applied, revision]);

  // Counting reads the whole table, so it follows on its own and never holds the rows back.
  useEffect(() => {
    let current = true;
    setTotal(null);
    databaseApi
      .count(connectionId, schema, tableName, applied)
      .then((count) => current && setTotal(count))
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [connectionId, schema, tableName, applied, revision]);

  useEffect(() => {
    let current = true;
    databaseApi
      .tableDetails(connectionId, schema, tableName)
      .then((found) => current && setDetails(found))
      .catch((reason: unknown) => current && setError(errorText(reason)));
    return () => {
      current = false;
    };
  }, [connectionId, schema, tableName, revision]);

  const refresh = () => {
    setRevision((value) => value + 1);
    void refreshSchemas(connectionId);
  };

  const filterByCell = useCallback(
    (column: string, cell: Cell, keep: boolean) => {
      const op = cell === null ? (keep ? "isNull" : "isNotNull") : keep ? "equals" : "notEquals";
      change(tabId, {
        offset: 0,
        filters: [...filters, { column, op, value: cellText(cell) }],
      });
      setShowFilters(true);
    },
    [change, tabId, filters],
  );

  const page = loaded?.page;
  const locked = lockedReason(connection, table);
  const edited = useTableEditing(tabId, table, page, locked !== null);
  const clearEdits = useTableEdits((s) => s.clear);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (saving || edited.changes.length === 0) return;
    setSaving(true);
    try {
      await databaseApi.applyChanges(connectionId, schema, tableName, edited.changes);
      clearEdits(tabId);
      setError(null);
      setRevision((value) => value + 1);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setSaving(false);
    }
  };

  const [importing, setImporting] = useState<{ path: string; first: CsvPreview } | null>(null);

  const exportTable = (format: ExportFormat) =>
    void exportRows(tableName, format, (path) =>
      databaseApi.exportTable(
        connectionId,
        schema,
        tableName,
        { offset: 0, limit: PAGE_SIZE, sort, filters: applied },
        format,
        path,
      ),
    );

  const chooseImport = async () => {
    try {
      const path = await pickFile({
        title: "Import CSV",
        defaultPath: connection.rootPath,
        filters: [
          { name: "CSV", extensions: ["csv", "tsv", "txt"] },
          { name: "All files", extensions: ["*"] },
        ],
      });
      if (typeof path !== "string") return;
      setImporting({ path, first: await databaseApi.csvPreview(path, null) });
    } catch (reason) {
      toast.error(errorText(reason));
    }
  };

  const loadValue = async ({ row, column }: CellPosition) => {
    const key = edited.keyAt(row);
    if (!key || !page) return null;
    return databaseApi.value(connectionId, schema, tableName, key, page.columns[column]);
  };

  const names = table?.columns.map((column) => column.name) ?? page?.columns ?? [];
  const first = loaded?.offset ?? 0;
  const last = first + (page?.rows.length ?? 0);

  return (
    <div
      className="flex h-full min-h-0 flex-col bg-bg-root"
      onKeyDown={(event) => {
        if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "s") return;
        event.preventDefault();
        event.stopPropagation();
        void save();
      }}
    >
      <div className="@container flex h-9 shrink-0 items-center gap-1.5 border-b border-border-subtle px-2">
        <SegmentedControl
          className="shrink-0"
          label="Table view"
          value={section}
          onValueChange={(next) => change(tabId, { section: next })}
          options={[
            { value: "data", label: "Data" },
            { value: "structure", label: "Structure" },
            { value: "ddl", label: "DDL" },
          ]}
        />
        <span className="flex-1" />
        {section === "data" && (
          <>
            <IconButton
              icon={Plus}
              label={locked ?? "Add row"}
              aria-disabled={locked !== null}
              className="aria-disabled:opacity-40"
              onClick={() => locked === null && edited.addRow()}
            />
            <IconButton
              icon={Funnel}
              label={showFilters ? "Hide filters" : "Filter rows"}
              weight={applied.length > 0 ? "fill" : "regular"}
              aria-pressed={showFilters}
              onClick={() => setShowFilters(!showFilters)}
            />
            <IconButton
              icon={Sidebar}
              label={showValue ? "Hide value panel" : "Show value panel"}
              weight={showValue ? "fill" : "regular"}
              aria-pressed={showValue}
              className="-scale-x-100"
              onClick={() => setShowValue(!showValue)}
            />
          </>
        )}
        <IconButton icon={ArrowClockwise} label="Refresh" onClick={refresh} />
        <Button
          variant="ghost"
          size="sm"
          title="Query this table in a console"
          onClick={() =>
            openNewConsole(
              connectionId,
              `SELECT *\nFROM ${tableInSql(connection.target, schema, tableName)}\nLIMIT 100;\n`,
            )
          }
        >
          <Terminal size={13} />
          <span className="@max-[470px]:sr-only">Query</span>
        </Button>
        <RowsMenu
          onExport={exportTable}
          onImport={
            table?.kind === "table" && !connection.target.readOnly
              ? () => void chooseImport()
              : undefined
          }
        />
        {importing && table && (
          <ImportDialog
            path={importing.path}
            first={importing.first}
            connectionId={connectionId}
            schema={schema}
            table={table}
            onClose={() => setImporting(null)}
            onImported={() => {
              setImporting(null);
              setRevision((value) => value + 1);
            }}
          />
        )}
      </div>

      {section === "data" && showFilters && (
        <FilterBar
          filters={filters}
          columns={names}
          onChange={(next) => change(tabId, { filters: next, offset: 0 })}
        />
      )}

      {error && <Notice tone="error">{error}</Notice>}

      <div className="min-h-0 flex-1">
        {section === "data" && page && (
          <GridWithValue
            part={loaded.part}
            label={`Rows of ${tableName}`}
            columns={page.columns.map((name) => {
              const column = table?.columns.find((item) => item.name === name);
              return {
                name,
                type: column?.dataType,
                primaryKey: column ? column.primaryKey !== null : false,
              };
            })}
            rows={edited.rows}
            newRows={edited.newRows}
            editing={edited.editing}
            onLoadValue={loadValue}
            firstRow={loaded.offset + 1}
            sort={sort}
            onSort={(column) => change(tabId, { sort: nextSort(sort, column), offset: 0 })}
            onFilter={filterByCell}
            showValue={showValue}
            onShowValue={setShowValue}
          />
        )}
        {section === "structure" && table && details && (
          <StructureView
            table={table}
            details={details}
            schema={schema}
            onOpenTable={(targetSchema, target) => (
              <Button
                variant="link"
                className="h-auto p-0 text-ui-xs"
                onClick={() => openTable(connectionId, targetSchema, target)}
              >
                {targetSchema === schema ? target : `${targetSchema}.${target}`}
              </Button>
            )}
          />
        )}
        {section === "ddl" && details && (
          <SqlText sql={details.ddl} dialect={ENGINES[connection.target.engine].dialect} />
        )}
      </div>

      {edited.changes.length > 0 && (
        <PendingBar
          count={edited.changes.length}
          saving={saving}
          dialect={ENGINES[connection.target.engine].dialect}
          preview={() =>
            databaseApi.previewChanges(connectionId, schema, tableName, edited.changes)
          }
          onApply={() => void save()}
          onDiscard={() => {
            clearEdits(tabId);
            setError(null);
          }}
        />
      )}

      {section === "data" && page && (
        <div className="flex h-8 shrink-0 items-center gap-2 border-t border-border-subtle px-2 text-ui-xs text-fg-muted tabular-nums">
          <span>
            {page.rows.length === 0
              ? "No rows"
              : `${(first + 1).toLocaleString("en-US")} to ${last.toLocaleString("en-US")}`}
            {total !== null && page.rows.length > 0 && ` of ${total.toLocaleString("en-US")}`}
          </span>
          <IconButton
            icon={CaretLeft}
            label="Previous page"
            size="sm"
            disabled={offset === 0}
            onClick={() => change(tabId, { offset: Math.max(0, offset - PAGE_SIZE) })}
          />
          <IconButton
            icon={CaretRight}
            label="Next page"
            size="sm"
            disabled={!page.hasMore}
            onClick={() => change(tabId, { offset: offset + PAGE_SIZE })}
          />
          <span className="flex-1" />
          {loading && <Spinner size={12} className="animate-spin" />}
          <span>{page.durationMs.toFixed(page.durationMs < 10 ? 1 : 0)} ms</span>
        </div>
      )}
    </div>
  );
}
