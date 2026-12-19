import { MySQL, PostgreSQL, SQLite, type SQLDialect } from "@codemirror/lang-sql";

import type { DatabaseEngine, DatabaseTarget, ServerTarget } from "./types";

interface Engine {
  label: string;
  dialect: SQLDialect;
  quote: '"' | "`";
  /** What to write before a statement to see how it would run. */
  explain: string;
}

export const ENGINES: Record<DatabaseEngine, Engine> = {
  sqlite: { label: "SQLite", dialect: SQLite, quote: '"', explain: "EXPLAIN QUERY PLAN" },
  postgres: { label: "PostgreSQL", dialect: PostgreSQL, quote: '"', explain: "EXPLAIN" },
  mysql: { label: "MySQL", dialect: MySQL, quote: "`", explain: "EXPLAIN" },
};

export const DEFAULT_PORTS: Record<ServerTarget["engine"], number> = {
  postgres: 5432,
  mysql: 3306,
};

/** Words that are common as table names and mean something in SQL. */
const RESERVED = new Set([
  "order",
  "group",
  "user",
  "table",
  "index",
  "select",
  "where",
  "from",
  "values",
  "references",
  "transaction",
  "default",
  "check",
  "case",
  "key",
  "rank",
  "row",
  "rows",
  "system",
]);

/** A table, column or schema name for SQL, quoted only when it has to be. */
export function quoteName(engine: DatabaseEngine, name: string): string {
  // PostgreSQL reads unquoted names in lower case.
  const plain = engine === "postgres" ? /^[a-z_][a-z0-9_]*$/ : /^[A-Za-z_][A-Za-z0-9_]*$/;
  if (plain.test(name) && !RESERVED.has(name.toLowerCase())) return name;
  const { quote } = ENGINES[engine];
  return quote + name.split(quote).join(quote + quote) + quote;
}

/** The schema whose tables need no prefix. */
export function defaultSchema(target: DatabaseTarget): string | null {
  if (target.engine === "sqlite") return "main";
  if (target.engine === "postgres") return "public";
  return target.database || null;
}

/** A table as a statement names it, with its schema when that is not the default one. */
export function tableInSql(target: DatabaseTarget, schema: string, table: string): string {
  const name = quoteName(target.engine, table);
  if (schema === defaultSchema(target)) return name;
  return `${quoteName(target.engine, schema)}.${name}`;
}

/** Where a database is: the path of a file, or the address of a server. */
export function describeTarget(target: DatabaseTarget): string {
  if (target.engine === "sqlite") return target.path;
  const place = `${target.user}@${target.host}:${target.port}`;
  return target.database ? `${place}/${target.database}` : place;
}
