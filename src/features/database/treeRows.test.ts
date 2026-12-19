import { describe, expect, it } from "vite-plus/test";

import type { LiveDatabase } from "./live";
import { treeRows } from "./treeRows";
import { activeFilters, nextSort } from "./tableViews";
import type { DatabaseConnection, DatabaseTable } from "./types";

const connection: DatabaseConnection = {
  id: "c",
  name: "app.db",
  rootPath: "/p",
  target: { engine: "sqlite", path: "/p/app.db", readOnly: false },
};

const table = (name: string, kind: DatabaseTable["kind"] = "table"): DatabaseTable => ({
  name,
  kind,
  columns: [
    {
      name: "id",
      dataType: "INTEGER",
      nullable: false,
      primaryKey: 1,
      defaultValue: null,
      generated: false,
    },
  ],
});

const live = (change: Partial<LiveDatabase> = {}): Record<string, LiveDatabase> => ({
  c: {
    state: "open",
    version: "3",
    schemas: [{ name: "main", tables: [table("users"), table("posts"), table("names", "view")] }],
    error: null,
    ...change,
  },
});

const keys = (open: string[], search = "", database = live()) =>
  treeRows({
    connections: [connection],
    consoles: [{ id: "q", connectionId: "c", name: "Console 1", sql: "" }],
    live: database,
    open: new Set(open),
    search,
  }).map((row) => row.key);

describe("treeRows", () => {
  it("shows only the connection until it is opened", () => {
    expect(keys([])).toEqual(["c"]);
  });

  it("lists consoles, tables, views and the columns of an open table", () => {
    expect(keys(["c", "c/main/table/users"])).toEqual([
      "c",
      "c/console/q",
      "c/main/table",
      "c/main/table/users",
      "c/main/table/users/id",
      "c/main/table/posts",
      "c/main/view",
      "c/main/view/names",
    ]);
  });

  it("closes groups, but a search looks into them", () => {
    expect(keys(["c", "closed:c/main/table"])).not.toContain("c/main/table/users");
    expect(keys(["c", "closed:c/main/table"], "USER")).toEqual([
      "c",
      "c/main/table",
      "c/main/table/users",
    ]);
  });

  it("adds a level when there are several schemas, and leaves out empty ones", () => {
    const schemas = [
      { name: "public", tables: [table("users")] },
      { name: "audit", tables: [table("log")] },
      { name: "empty", tables: [] },
    ];
    expect(keys(["c", "closed:c/audit"], "", live({ schemas }))).toEqual([
      "c",
      "c/console/q",
      "c/public",
      "c/public/table",
      "c/public/table/users",
      "c/audit",
    ]);
  });

  it("says why a database has nothing to show", () => {
    const failed = live({ state: "failed", schemas: [], error: "No file" });
    expect(keys(["c"], "", failed)).toContain("c/error");
    expect(keys(["c"], "", live({ schemas: [] }))).toContain("c/empty");
  });
});

describe("table view helpers", () => {
  it("cycles the sort of a column", () => {
    const up = nextSort([], "a");
    const down = nextSort(up, "a");
    expect([up, down, nextSort(down, "a")]).toEqual([
      [{ column: "a", descending: false }],
      [{ column: "a", descending: true }],
      [],
    ]);
  });

  it("ignores a text filter without text, but not a comparison with empty text", () => {
    const filter = (op: "contains" | "equals") => ({ column: "a", op, value: "" });
    expect(activeFilters([filter("contains"), filter("equals")])).toEqual([filter("equals")]);
  });
});
