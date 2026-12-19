export interface SqlStatement {
  text: string;
  from: number;
  to: number;
}

const WORD = /[A-Za-z_]/;
const WORD_REST = /[A-Za-z0-9_$]/;

/** The position after the quoted text that starts at `start`; a doubled quote stays inside. */
function afterQuote(sql: string, start: number, close: string): number {
  let index = start + 1;
  while (index < sql.length) {
    if (sql[index] === close) {
      if (sql[index + 1] !== close) return index + 1;
      index += 1;
    }
    index += 1;
  }
  return sql.length;
}

/** The position after a comment that starts at `start`, or null when there is none. */
function afterComment(sql: string, start: number): number | null {
  if (sql.startsWith("--", start)) {
    const end = sql.indexOf("\n", start);
    return end === -1 ? sql.length : end + 1;
  }
  if (sql.startsWith("/*", start)) {
    const end = sql.indexOf("*/", start + 2);
    return end === -1 ? sql.length : end + 2;
  }
  return null;
}

/**
 * Splits SQL at its semicolons, but not inside text, comments and trigger bodies. Comments before a
 * statement are left out of it, and a part with only comments is no statement.
 */
export function splitStatements(sql: string): SqlStatement[] {
  const statements: SqlStatement[] = [];
  let from = -1;
  let end = 0;
  let words: string[] = [];
  let depth = 0;

  const finish = () => {
    if (from !== -1) statements.push({ text: sql.slice(from, end), from, to: end });
    from = -1;
    words = [];
    depth = 0;
  };

  let index = 0;
  while (index < sql.length) {
    const char = sql[index];
    const comment = afterComment(sql, index);
    if (comment !== null) {
      index = comment;
      continue;
    }
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if (char === ";" && depth === 0) {
      finish();
      index += 1;
      continue;
    }
    if (from === -1) from = index;
    if (char === "'" || char === '"' || char === "`") {
      index = afterQuote(sql, index, char);
    } else if (char === "[") {
      index = afterQuote(sql, index, "]");
    } else if (WORD.test(char)) {
      const start = index;
      while (index < sql.length && WORD_REST.test(sql[index])) index += 1;
      const word = sql.slice(start, index).toLowerCase();
      if (words.length < 4) words.push(word);
      // Only a trigger body holds statements of its own: BEGIN ... END, with CASE ... END inside.
      if (words[0] === "create" && words.includes("trigger")) {
        if (word === "begin" || (word === "case" && depth > 0)) depth += 1;
        else if (word === "end" && depth > 0) depth -= 1;
      }
    } else {
      index += 1;
    }
    end = index;
  }
  finish();
  return statements;
}

/** The statement the cursor is in or right behind, else the one before it, else the next. */
export function statementAt(statements: SqlStatement[], position: number): SqlStatement | null {
  const inside = statements.find((item) => position >= item.from && position <= item.to + 1);
  if (inside) return inside;
  const before = statements.filter((item) => item.to < position);
  return before[before.length - 1] ?? statements[0] ?? null;
}
