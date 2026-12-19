import type { SqlConsole } from "./connections";
import type { LiveDatabase } from "./live";
import type { DatabaseColumn, DatabaseConnection, DatabaseTable } from "./types";

export type TreeRow =
  | { kind: "connection"; key: string; connection: DatabaseConnection; open: boolean }
  | { kind: "note"; key: string; text: string; error: boolean }
  | { kind: "console"; key: string; console: SqlConsole }
  | { kind: "group"; key: string; label: string; count: number; open: boolean }
  | { kind: "table"; key: string; connectionId: string; table: DatabaseTable; open: boolean }
  | { kind: "column"; key: string; column: DatabaseColumn };

interface TreeInput {
  connections: DatabaseConnection[];
  consoles: SqlConsole[];
  live: Record<string, LiveDatabase>;
  /** Keys of the rows that are open. */
  open: ReadonlySet<string>;
  search: string;
}

/** The visible rows of the Databases view from top to bottom. */
export function treeRows({ connections, consoles, live, open, search }: TreeInput): TreeRow[] {
  const query = search.trim().toLowerCase();
  const rows: TreeRow[] = [];
  for (const connection of connections) {
    const { id } = connection;
    const isOpen = open.has(id);
    rows.push({ kind: "connection", key: id, connection, open: isOpen });
    if (!isOpen) continue;

    for (const item of consoles) {
      if (item.connectionId !== id) continue;
      if (query && !item.name.toLowerCase().includes(query)) continue;
      rows.push({ kind: "console", key: `${id}/console/${item.id}`, console: item });
    }

    const database = live[id];
    if (!database || database.state === "opening") continue;
    if (database.error !== null) {
      rows.push({ kind: "note", key: `${id}/error`, text: database.error, error: true });
      continue;
    }
    const tables = database.schemas
      .flatMap((schema) => schema.tables)
      .filter((table) => !query || table.name.toLowerCase().includes(query));
    if (tables.length === 0) {
      const text = query ? "Nothing found" : "No tables yet";
      rows.push({ kind: "note", key: `${id}/empty`, text, error: false });
      continue;
    }
    for (const [kind, label] of [
      ["table", "Tables"],
      ["view", "Views"],
    ] as const) {
      const found = tables.filter((table) => table.kind === kind);
      if (found.length === 0) continue;
      // Groups start open, so their key marks the closed ones.
      const key = `${id}/${kind}`;
      const groupOpen = query !== "" || !open.has(`closed:${key}`);
      rows.push({ kind: "group", key, label, count: found.length, open: groupOpen });
      if (!groupOpen) continue;
      for (const table of found) {
        const tableKey = `${key}/${table.name}`;
        const tableOpen = open.has(tableKey);
        rows.push({ kind: "table", key: tableKey, connectionId: id, table, open: tableOpen });
        if (!tableOpen) continue;
        for (const column of table.columns) {
          rows.push({ kind: "column", key: `${tableKey}/${column.name}`, column });
        }
      }
    }
  }
  return rows;
}
