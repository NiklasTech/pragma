import type { SqlConsole } from "./connections";
import type { LiveDatabase } from "./live";
import type { DatabaseColumn, DatabaseConnection, DatabaseTable } from "./types";

/** `nested` rows sit below a schema and are indented once more. */
export type TreeRow =
  | { kind: "connection"; key: string; connection: DatabaseConnection; open: boolean }
  | { kind: "note"; key: string; text: string; error: boolean }
  | { kind: "console"; key: string; console: SqlConsole }
  | { kind: "schema"; key: string; name: string; open: boolean }
  | { kind: "group"; key: string; label: string; count: number; open: boolean; nested: boolean }
  | {
      kind: "table";
      key: string;
      connection: DatabaseConnection;
      schema: string;
      table: DatabaseTable;
      open: boolean;
      nested: boolean;
    }
  | { kind: "column"; key: string; column: DatabaseColumn; nested: boolean };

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
    const schemas = database.schemas
      .map((schema) => ({
        name: schema.name,
        tables: schema.tables.filter((table) => !query || table.name.toLowerCase().includes(query)),
      }))
      .filter((schema) => schema.tables.length > 0);
    if (schemas.length === 0) {
      const text = query ? "Nothing found" : "No tables yet";
      rows.push({ kind: "note", key: `${id}/empty`, text, error: false });
      continue;
    }
    // Schemas and groups start open, so the set marks the closed ones. A search looks into all.
    const isGroupOpen = (key: string) => query !== "" || !open.has(`closed:${key}`);
    // With a single schema its name says nothing.
    const nested = database.schemas.length > 1;
    for (const schema of schemas) {
      const schemaKey = `${id}/${schema.name}`;
      if (nested) {
        const schemaOpen = isGroupOpen(schemaKey);
        rows.push({ kind: "schema", key: schemaKey, name: schema.name, open: schemaOpen });
        if (!schemaOpen) continue;
      }
      for (const [kind, label] of [
        ["table", "Tables"],
        ["view", "Views"],
      ] as const) {
        const found = schema.tables.filter((table) => table.kind === kind);
        if (found.length === 0) continue;
        const key = `${schemaKey}/${kind}`;
        const groupOpen = isGroupOpen(key);
        rows.push({ kind: "group", key, label, count: found.length, open: groupOpen, nested });
        if (!groupOpen) continue;
        for (const table of found) {
          const tableKey = `${key}/${table.name}`;
          const tableOpen = open.has(tableKey);
          rows.push({
            kind: "table",
            key: tableKey,
            connection,
            schema: schema.name,
            table,
            open: tableOpen,
            nested,
          });
          if (!tableOpen) continue;
          for (const column of table.columns) {
            rows.push({ kind: "column", key: `${tableKey}/${column.name}`, column, nested });
          }
        }
      }
    }
  }
  return rows;
}
