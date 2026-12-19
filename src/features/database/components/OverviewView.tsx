import { Eye, Lock, Table, Terminal } from "@phosphor-icons/react";

import { Button } from "@/shared/components/ui/button";

import { describeTarget, ENGINES } from "../engines";
import type { LiveDatabase } from "../live";
import { openNewConsole, openTable } from "../openDatabase";
import type { DatabaseConnection } from "../types";

/** What a database file holds, shown when it is opened from the file tree. */
export function OverviewView({
  connection,
  database,
}: {
  connection: DatabaseConnection;
  database: LiveDatabase;
}) {
  const tables = database.schemas.flatMap((schema) =>
    schema.tables.map((table) => ({ schema: schema.name, table })),
  );
  const { target } = connection;
  const path = describeTarget(target);
  const inProject = path.startsWith(`${connection.rootPath}/`);
  const shownPath = inProject ? path.slice(connection.rootPath.length + 1) : path;
  return (
    <div className="h-full overflow-auto bg-bg-root p-6">
      <div className="mx-auto max-w-2xl">
        <div className="flex items-start gap-4">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-ui-lg font-semibold">{connection.name}</h2>
            <p className="mt-0.5 flex items-center gap-1.5 text-ui-xs text-fg-muted">
              {target.readOnly && <Lock size={12} aria-label="Read-only" />}
              <span className="truncate" title={path}>
                {ENGINES[target.engine].label} {database.version}, {shownPath}
              </span>
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => openNewConsole(connection.id)}>
            <Terminal size={13} />
            New console
          </Button>
        </div>
        {tables.length === 0 ? (
          <p className="mt-6 text-ui-sm text-fg-muted">
            There are no tables yet. A console can create some.
          </p>
        ) : (
          <div className="mt-4 divide-y divide-border-subtle border-y border-border-subtle">
            {tables.map(({ schema, table }) => (
              <Button
                key={`${schema}.${table.name}`}
                variant="ghost"
                onClick={() => openTable(connection.id, schema, table.name)}
                className="h-8 w-full justify-start gap-2 rounded-none px-2 font-mono text-ui-xs font-normal"
              >
                {table.kind === "view" ? (
                  <Eye size={14} aria-label="View" />
                ) : (
                  <Table size={14} aria-label="Table" />
                )}
                <span className="min-w-0 flex-1 truncate text-left text-fg-default">
                  {table.name}
                </span>
                <span className="text-fg-subtle tabular-nums">
                  {table.columns.length} {table.columns.length === 1 ? "column" : "columns"}
                </span>
              </Button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
