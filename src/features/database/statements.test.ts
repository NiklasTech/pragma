import { describe, expect, it } from "vite-plus/test";

import { splitStatements, statementAt } from "./statements";

const texts = (sql: string) => splitStatements(sql).map((statement) => statement.text);

describe("splitStatements", () => {
  it("splits at semicolons and drops empty parts", () => {
    expect(texts("SELECT 1; ;\nSELECT 2")).toEqual(["SELECT 1", "SELECT 2"]);
    expect(texts(" \n ")).toEqual([]);
  });

  it("keeps semicolons inside text, names and comments", () => {
    expect(texts("SELECT 'a;''b;', \"c;d\", [e;f] /* g; */ FROM t -- h;\n; SELECT 2")).toEqual([
      "SELECT 'a;''b;', \"c;d\", [e;f] /* g; */ FROM t",
      "SELECT 2",
    ]);
  });

  it("leaves comments before a statement and comments alone out", () => {
    expect(texts("-- first\nSELECT 1; -- done")).toEqual(["SELECT 1"]);
  });

  it("keeps a trigger in one piece, also with CASE in it", () => {
    const trigger =
      "CREATE TRIGGER t AFTER INSERT ON a BEGIN UPDATE b SET c = CASE WHEN 1 THEN 2 END; DELETE FROM d; END";
    expect(texts(`${trigger}; SELECT 1`)).toEqual([trigger, "SELECT 1"]);
  });

  it("does not take a transaction for a trigger body", () => {
    expect(texts("BEGIN; DELETE FROM a; COMMIT")).toEqual(["BEGIN", "DELETE FROM a", "COMMIT"]);
  });

  it("survives text that never ends", () => {
    expect(texts("SELECT 'open; SELECT 2")).toEqual(["SELECT 'open; SELECT 2"]);
  });
});

describe("statementAt", () => {
  const sql = "SELECT 1;\n\nSELECT 2;\n\n\n";
  const statements = splitStatements(sql);

  it("finds the statement around the cursor", () => {
    expect(statementAt(statements, 3)?.text).toBe("SELECT 1");
    expect(statementAt(statements, 9)?.text).toBe("SELECT 1");
    expect(statementAt(statements, 11)?.text).toBe("SELECT 2");
  });

  it("takes the one before when the cursor is in empty space", () => {
    expect(statementAt(statements, sql.length)?.text).toBe("SELECT 2");
    expect(statementAt([], 0)).toBeNull();
  });
});
