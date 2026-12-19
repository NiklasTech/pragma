import { describe, expect, it } from "vite-plus/test";

import {
  addRow,
  keyOf,
  NO_EDITS,
  setInserted,
  setValue,
  toChanges,
  toggleDelete,
  undoRow,
} from "./edits";
import type { DatabaseColumn } from "./types";

const column = (name: string, primaryKey: number | null = null): DatabaseColumn => ({
  name,
  dataType: "",
  nullable: true,
  primaryKey,
  defaultValue: null,
  generated: false,
});

const key = (value: string) => [{ column: "id", value }];

describe("table edits", () => {
  it("names a row by its whole primary key", () => {
    const columns = [column("id", 1), column("name"), column("part", 2)];
    expect(keyOf(columns, ["id", "name", "part"], [7, "x", "a"])).toEqual([
      { column: "id", value: "7" },
      { column: "part", value: "a" },
    ]);
    expect(keyOf(columns, ["id", "name", "part"], [7, "x", null])).toBeNull();
    expect(keyOf([column("name")], ["name"], ["x"])).toBeNull();
  });

  it("forgets an edit that sets the old value again", () => {
    const once = setValue(NO_EDITS, key("1"), "score", "2", 1);
    expect(toChanges(once)).toEqual([
      { kind: "update", key: key("1"), set: [{ column: "score", value: "2" }] },
    ]);
    expect(setValue(once, key("1"), "score", "1", 1)).toEqual(NO_EDITS);
  });

  it("tells NULL from empty text", () => {
    expect(toChanges(setValue(NO_EDITS, key("1"), "name", "", null))).toHaveLength(1);
    expect(toChanges(setValue(NO_EDITS, key("1"), "name", null, ""))).toHaveLength(1);
    expect(toChanges(setValue(NO_EDITS, key("1"), "name", null, null))).toHaveLength(0);
  });

  it("deletes first, leaves updates of deleted rows out and adds rows in the order they came", () => {
    let edits = setValue(NO_EDITS, key("1"), "name", "a", "b");
    edits = setValue(edits, key("2"), "name", "c", "b");
    edits = toggleDelete(edits, key("1"));
    edits = setInserted(addRow(edits, "first"), "first", "name", "n");
    edits = addRow(edits, "second", { name: null });
    expect(toChanges(edits)).toEqual([
      { kind: "delete", key: key("1") },
      { kind: "update", key: key("2"), set: [{ column: "name", value: "c" }] },
      { kind: "insert", values: [{ column: "name", value: "n" }] },
      { kind: "insert", values: [{ column: "name", value: null }] },
    ]);
  });

  it("takes back a row", () => {
    const edits = toggleDelete(setValue(NO_EDITS, key("1"), "name", "a", "b"), key("1"));
    expect(undoRow(edits, { key: key("1") })).toEqual(NO_EDITS);
    expect(undoRow(addRow(NO_EDITS, "x"), { id: "x" })).toEqual(NO_EDITS);
    expect(toggleDelete(toggleDelete(NO_EDITS, key("1")), key("1"))).toEqual(NO_EDITS);
  });
});
