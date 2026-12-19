import { readNumberInput, readStringInput } from "@/features/agent/toolInput";
import { databaseApi } from "@/features/database/api";
import { cellText, isPartial } from "@/features/database/cells";
import { useConnectionsStore } from "@/features/database/connections";
import { defaultSchema, describeTarget, ENGINES, tableInSql } from "@/features/database/engines";
import { useLiveDatabases } from "@/features/database/live";
import { splitStatements } from "@/features/database/statements";
import type {
  Cell,
  DatabaseConnection,
  DatabaseSchema,
  DatabaseTable,
  StatementResult,
} from "@/features/database/types";
import { isSameServer } from "@/features/database/useFoundDatabases";

import { requestSpawnApproval } from "../children/acpSpawn";
import type { PragmaToolContext, PragmaToolHandler } from "./types";

const DEFAULT_ROWS = 50;
const MAX_ROWS = 500;
const MAX_CELL = 300;
/** Replies are capped at 64 KiB, and a cut table would be hard to read. */
const MAX_TEXT = 48_000;

/** The databases of a project that agents may use. */
export function agentDatabases(rootPath: string): DatabaseConnection[] {
  return useConnectionsStore
    .getState()
    .connections.filter((item) => item.rootPath === rootPath && !item.hiddenFromAgents);
}

function requiredDatabase(args: unknown, context: PragmaToolContext): DatabaseConnection {
  const all = agentDatabases(context.rootPath);
  if (all.length === 0) {
    throw new Error("The user has not connected a database for this project in Pragma.");
  }
  const wanted = readStringInput(args, "database").trim();
  if (!wanted && all.length === 1) return all[0];
  const named = all.filter((item) => item.name === wanted);
  if (named.length === 1) return named[0];
  const known = all.map((item) => `${item.name} (${describeTarget(item.target)})`).join(", ");
  throw new Error(
    `${wanted ? `No single database "${wanted}"` : "database is required"}. Known: ${known}.`,
  );
}

/** Connects when needed and returns what is in the database. */
async function opened(connection: DatabaseConnection): Promise<DatabaseSchema[]> {
  await useLiveDatabases.getState().open(connection.id);
  const live = useLiveDatabases.getState().byId[connection.id];
  if (live?.state !== "open") {
    throw new Error(`Could not open ${connection.name}: ${live?.error ?? "unknown reason"}`);
  }
  return live.schemas;
}

async function list(_args: unknown, context: PragmaToolContext): Promise<string> {
  const connections = agentDatabases(context.rootPath);
  const lines = connections.map(({ name, target }) => {
    const access = target.readOnly ? ", read-only" : "";
    return `- ${name}: ${ENGINES[target.engine].label}, ${describeTarget(target)}${access}`;
  });
  const all = useConnectionsStore.getState().connections;
  const found = await databaseApi.findServers(context.rootPath).catch(() => []);
  const unused = found.filter(
    (server) =>
      !all.some(
        ({ rootPath, target }) => rootPath === context.rootPath && isSameServer(target, server),
      ),
  );
  const more =
    unused.length > 0
      ? `\nNot connected yet; the user can do that in Pragma's Databases view:\n${unused
          .map(
            (server) => `- ${server.name} (${ENGINES[server.engine].label}, from ${server.source})`,
          )
          .join("\n")}`
      : "";
  return `${lines.length > 0 ? `Databases:\n${lines.join("\n")}` : "No database is connected."}${more}`;
}

const columnLine = (column: DatabaseTable["columns"][number]): string =>
  [
    `${column.name} ${column.dataType || "any"}`,
    column.primaryKey !== null && "primary key",
    !column.nullable && column.primaryKey === null && "not null",
    column.defaultValue !== null && !column.generated && `default ${column.defaultValue}`,
    column.generated && "generated",
  ]
    .filter(Boolean)
    .join(", ");

/** Finds `name` or `schema.name`; a name alone means the default schema first. */
export function findNamedTable(
  connection: DatabaseConnection,
  schemas: DatabaseSchema[],
  wanted: string,
): { schema: string; table: DatabaseTable } | undefined {
  const all = schemas.flatMap((schema) =>
    schema.tables.map((table) => ({ schema: schema.name, table })),
  );
  const exact = all.find(
    (item) =>
      `${item.schema}.${item.table.name}` === wanted ||
      tableInSql(connection.target, item.schema, item.table.name) === wanted,
  );
  if (exact) return exact;
  const named = all.filter((item) => item.table.name === wanted);
  const preferred = defaultSchema(connection.target);
  return (
    named.find((item) => item.schema === preferred) ?? (named.length === 1 ? named[0] : undefined)
  );
}

async function schema(args: unknown, context: PragmaToolContext): Promise<string> {
  const connection = requiredDatabase(args, context);
  await opened(connection);
  // Agents run migrations in a terminal, so the list is read again each time.
  await useLiveDatabases.getState().refresh(connection.id);
  const schemas = await opened(connection);
  const wanted = readStringInput(args, "table").trim();
  if (!wanted) {
    const lines = schemas.flatMap((item) =>
      item.tables.map((table) => {
        const name = tableInSql(connection.target, item.name, table.name);
        const columns = table.columns
          .map((column) => `${column.name} ${column.dataType}`.trim())
          .join(", ");
        return `- ${name}${table.kind === "view" ? " (view)" : ""}: ${columns}`;
      }),
    );
    const head = `${connection.name}, ${ENGINES[connection.target.engine].label}`;
    return lines.length > 0 ? cut(`${head}:\n${lines.join("\n")}`) : `${head} has no tables.`;
  }
  const found = findNamedTable(connection, schemas, wanted);
  if (!found) throw new Error(`No table "${wanted}" in ${connection.name}.`);
  const details = await databaseApi.tableDetails(connection.id, found.schema, found.table.name);
  const parts = [
    `${found.table.kind} ${tableInSql(connection.target, found.schema, found.table.name)}`,
    ...found.table.columns.map((column) => `- ${columnLine(column)}`),
  ];
  if (details.indexes.length > 0) {
    parts.push(
      "Indexes:",
      ...details.indexes.map(
        (index) => `- ${index.name} (${index.columns.join(", ")})${index.unique ? ", unique" : ""}`,
      ),
    );
  }
  if (details.foreignKeys.length > 0) {
    parts.push(
      "Foreign keys:",
      ...details.foreignKeys.map(
        (key) =>
          `- ${key.columns.join(", ")} to ${tableInSql(connection.target, key.targetSchema, key.targetTable)}` +
          `${key.targetColumns.length > 0 ? ` (${key.targetColumns.join(", ")})` : ""}, on delete ${key.onDelete.toLowerCase()}`,
      ),
    );
  }
  return cut(`${parts.join("\n")}\nSQL:\n${details.ddl}`);
}

const cut = (text: string) =>
  text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}\n(cut, ask for less)` : text;

function shown(cell: Cell): string {
  if (cell === null) return "NULL";
  if (isPartial(cell) && cell.kind === "blob") return `(binary, ${cell.size} bytes)`;
  const text = cellText(cell).replace(/\r?\n/g, "\\n").replace(/\|/g, "\\|");
  return text.length > MAX_CELL ? `${text.slice(0, MAX_CELL)}...` : text;
}

/** A result as a table in text. */
export function resultText(result: StatementResult): string {
  if (result.columns.length === 0) {
    return result.affected === null
      ? "Done."
      : `${result.affected} ${result.affected === 1 ? "row" : "rows"} changed.`;
  }
  if (result.rows.length === 0) return `No rows. Columns: ${result.columns.join(", ")}.`;
  const lines = [
    result.columns.join(" | "),
    ...result.rows.map((row) => row.map(shown).join(" | ")),
  ];
  const count = result.truncated
    ? `First ${result.rows.length} rows, there are more:`
    : `${result.rows.length} ${result.rows.length === 1 ? "row" : "rows"}:`;
  return cut(`${count}\n${lines.join("\n")}`);
}

function requiredSql(args: unknown): string {
  const sql = readStringInput(args, "sql").trim();
  if (!sql) throw new Error("sql is required");
  return sql;
}

async function query(args: unknown, context: PragmaToolContext): Promise<string> {
  const sql = requiredSql(args);
  const connection = requiredDatabase(args, context);
  await opened(connection);
  const limit = Math.trunc(readNumberInput(args, "limit") ?? DEFAULT_ROWS);
  const result = await databaseApi.read(connection.id, sql, Math.min(Math.max(limit, 1), MAX_ROWS));
  if (result.error !== null) throw new Error(result.error);
  return resultText(result);
}

async function execute(args: unknown, context: PragmaToolContext): Promise<string> {
  const sql = requiredSql(args);
  const connection = requiredDatabase(args, context);
  if (connection.target.readOnly) {
    throw new Error(`The user made ${connection.name} read-only.`);
  }
  // Data cannot be brought back by git, so this asks even when agent actions are approved.
  const permitted = await requestSpawnApproval(context.sessionId, {
    toolCallId: context.requestId,
    toolName: "database_execute",
    args,
    description: `On ${connection.name}, ${describeTarget(connection.target)}`,
    code: sql,
  });
  if (!permitted) return "The user did not allow it. Nothing changed.";
  await opened(connection);
  const statements = splitStatements(sql, connection.target.engine).map((item) => item.text);
  if (statements.length === 0) throw new Error("There is no statement in sql.");
  const console = `agent-${crypto.randomUUID()}`;
  try {
    const results = await databaseApi.run(connection.id, console, statements, DEFAULT_ROWS);
    void useLiveDatabases.getState().refresh(connection.id);
    const texts = results.map((result, index) => {
      const outcome = result.error === null ? resultText(result) : `Failed: ${result.error}`;
      return results.length > 1 || statements.length > 1 ? `${index + 1}. ${outcome}` : outcome;
    });
    const left = statements.length - results.length;
    if (left > 0) texts.push(`${left} more did not run.`);
    return texts.join("\n");
  } finally {
    // Rolls back a transaction that was not committed.
    await databaseApi.closeConsole(connection.id, console).catch(() => {});
  }
}

export const DATABASE_TOOLS: Record<string, PragmaToolHandler> = {
  database_list: list,
  database_schema: schema,
  database_query: query,
  database_execute: execute,
};
