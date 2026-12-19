import { describe, expect, it } from "vite-plus/test";

import { guessFields, looksLikeHeader, missingColumns } from "./csvMapping";
import { fileName } from "./exportRows";
import type { CsvPreview, DatabaseColumn } from "./types";

const column = (name: string, change: Partial<DatabaseColumn> = {}): DatabaseColumn => ({
  name,
  dataType: "text",
  nullable: true,
  primaryKey: null,
  defaultValue: null,
  generated: false,
  ...change,
});

const columns = [
  column("id", { primaryKey: 1, nullable: false }),
  column("twice", { generated: true }),
  column("first_name", { nullable: false }),
  column("city", { nullable: false, defaultValue: "'Berlin'" }),
];

const preview = (...rows: string[][]): CsvPreview => ({ delimiter: ",", rows, hasMore: false });

describe("CSV import", () => {
  it("finds the header and maps by name, however it is written", () => {
    const file = preview(["First Name", "ID", "other"], ["Ada", "1", "x"]);
    expect(looksLikeHeader(file, columns)).toBe(true);
    expect(guessFields(file, columns, true)).toEqual({ id: 1, first_name: 0 });
  });

  it("maps by position without a header and skips computed columns", () => {
    const file = preview(["1", "Ada"]);
    expect(looksLikeHeader(file, columns)).toBe(false);
    expect(guessFields(file, columns, false)).toEqual({ id: 0, first_name: 1 });
  });

  it("names columns that would stay without a value", () => {
    expect(missingColumns(columns, {})).toEqual(["first_name"]);
    expect(missingColumns(columns, { first_name: 0 })).toEqual([]);
  });
});

describe("fileName", () => {
  it("keeps names usable as files", () => {
    expect(fileName('odd "name/', "csv")).toBe("odd-name.csv");
    expect(fileName("größen", "json")).toBe("größen.json");
    expect(fileName("///", "sql")).toBe("export.sql");
  });
});
