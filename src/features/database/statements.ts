import type { DatabaseEngine } from "./types";

export interface SqlStatement {
  text: string;
  from: number;
  to: number;
}

const WORD = /[A-Za-z_]/;
const WORD_REST = /[A-Za-z0-9_$]/;

/** The position after the quoted text that starts at `start`; a doubled quote stays inside. */
function afterQuote(sql: string, start: number, close: string, backslash: boolean): number {
  let index = start + 1;
  while (index < sql.length) {
    if (backslash && sql[index] === "\\") {
      index += 2;
      continue;
    }
    if (sql[index] === close) {
      if (sql[index + 1] !== close) return index + 1;
      index += 1;
    }
    index += 1;
  }
  return sql.length;
}

/** The position after a comment that starts at `start`, or null when there is none. */
function afterComment(sql: string, start: number, engine: DatabaseEngine): number | null {
  if (sql.startsWith("--", start) || (engine === "mysql" && sql[start] === "#")) {
    const end = sql.indexOf("\n", start);
    return end === -1 ? sql.length : end + 1;
  }
  if (sql.startsWith("/*", start)) {
    const end = sql.indexOf("*/", start + 2);
    return end === -1 ? sql.length : end + 2;
  }
  return null;
}

/** The position after `$$ ... $$` or `$tag$ ... $tag$`, or null when none starts here. */
function afterDollarQuote(sql: string, start: number): number | null {
  const tag = /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(start, start + 70))?.[0];
  if (!tag) return null;
  const end = sql.indexOf(tag, start + tag.length);
  return end === -1 ? sql.length : end + tag.length;
}

/** What can hold statements of its own between BEGIN and END. */
const WITH_BODY = ["trigger", "procedure", "function", "event"];

/**
 * Splits SQL at its semicolons, but not inside text, comments and the bodies of triggers and
 * procedures. Comments before a statement are left out of it, and a part with only comments is no
 * statement.
 */
export function splitStatements(sql: string, engine: DatabaseEngine): SqlStatement[] {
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
    const comment = afterComment(sql, index, engine);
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
    const dollar = engine === "postgres" && char === "$" ? afterDollarQuote(sql, index) : null;
    if (dollar !== null) {
      index = dollar;
    } else if (char === "'" || char === '"' || char === "`") {
      // PostgreSQL has backslashes only in E'...'.
      const escapes =
        engine === "mysql"
          ? char !== "`"
          : engine === "postgres" &&
            char === "'" &&
            /(?:^|[^A-Za-z0-9_$])e$/i.test(sql.slice(Math.max(0, index - 2), index));
      index = afterQuote(sql, index, char, escapes);
    } else if (char === "[" && engine === "sqlite") {
      index = afterQuote(sql, index, "]", false);
    } else if (WORD.test(char)) {
      const start = index;
      while (index < sql.length && WORD_REST.test(sql[index])) index += 1;
      const word = sql.slice(start, index).toLowerCase();
      if (words.length < 10) words.push(word);
      if (words[0] === "create" && words.some((item) => WITH_BODY.includes(item))) {
        if (word === "begin" || (word === "case" && depth > 0)) {
          depth += 1;
        } else if (word === "end" && depth > 0) {
          // END IF and END LOOP close what was not counted.
          if (!/^\s+(if|loop|while|repeat)\b/i.test(sql.slice(index, index + 20))) depth -= 1;
          // END CASE must not open another one.
          const closing = /^\s+case\b/i.exec(sql.slice(index, index + 20));
          if (closing) index += closing[0].length;
        }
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
