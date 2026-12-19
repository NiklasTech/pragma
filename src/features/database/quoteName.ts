const PLAIN = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** A table or column name for SQL, quoted only when it has to be. */
export function quoteName(name: string): string {
  return PLAIN.test(name) && !RESERVED.has(name.toLowerCase())
    ? name
    : `"${name.replace(/"/g, '""')}"`;
}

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
]);
