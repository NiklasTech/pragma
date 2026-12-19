import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type {
  DatabaseConnection,
  DatabaseSchema,
  StatementResult,
} from "@/features/database/types";

const mocks = vi.hoisted(() => ({
  api: {
    findServers: vi.fn(),
    tableDetails: vi.fn(),
    read: vi.fn(),
    run: vi.fn(),
    closeConsole: vi.fn(),
  },
  connections: [] as unknown[],
  live: { byId: {} as Record<string, unknown>, open: vi.fn(), refresh: vi.fn() },
  approve: vi.fn(),
}));

vi.mock("@/features/database/api", () => ({ databaseApi: mocks.api }));
vi.mock("@/features/database/connections", () => ({
  useConnectionsStore: { getState: () => ({ connections: mocks.connections }) },
}));
vi.mock("@/features/database/live", () => ({
  useLiveDatabases: { getState: () => mocks.live },
}));
vi.mock("../children/acpSpawn", () => ({ requestSpawnApproval: mocks.approve }));

const { agentDatabases, DATABASE_TOOLS, resultText } = await import("./databaseTools");

const context = { sessionId: "me", requestId: "r1", cwd: "/p/worktree", rootPath: "/p" };

const shop: DatabaseConnection = {
  id: "c1",
  name: "shop",
  rootPath: "/p",
  target: {
    engine: "postgres",
    host: "localhost",
    port: 5432,
    user: "ada",
    database: "shop",
    tls: "prefer",
    readOnly: false,
  },
};

const table = (name: string) => ({
  name,
  kind: "table" as const,
  columns: [
    {
      name: "id",
      dataType: "bigint",
      nullable: false,
      primaryKey: 1,
      defaultValue: null,
      generated: false,
    },
  ],
});
const schemas: DatabaseSchema[] = [
  { name: "audit", tables: [table("log"), table("users")] },
  { name: "public", tables: [table("users")] },
];

const result = (change: Partial<StatementResult>): StatementResult => ({
  columns: [],
  rows: [],
  truncated: false,
  affected: null,
  durationMs: 1,
  error: null,
  ...change,
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.connections = [shop];
  mocks.live.byId = { c1: { state: "open", schemas, error: null } };
  mocks.api.findServers.mockResolvedValue([]);
  mocks.api.closeConsole.mockResolvedValue(undefined);
});

describe("DATABASE_TOOLS", () => {
  it("offers only the project's databases that are not hidden", async () => {
    mocks.connections = [
      shop,
      { ...shop, id: "c2", name: "secret", hiddenFromAgents: true },
      { ...shop, id: "c3", name: "elsewhere", rootPath: "/other" },
    ];
    expect(agentDatabases("/p").map((item) => item.name)).toEqual(["shop"]);
    const text = await DATABASE_TOOLS.database_list({}, context);
    expect(text).toContain("- shop: PostgreSQL, ada@localhost:5432/shop");
    expect(text).not.toMatch(/secret|elsewhere/);
    await expect(
      DATABASE_TOOLS.database_query({ database: "secret", sql: "SELECT 1" }, context),
    ).rejects.toThrow("Known: shop");
  });

  it("lists tables with their schema and describes one", async () => {
    const all = await DATABASE_TOOLS.database_schema({}, context);
    expect(all).toContain("- audit.log: id bigint");
    expect(all).toContain("- users: id bigint");
    expect(mocks.live.refresh).toHaveBeenCalledWith("c1");
    mocks.api.tableDetails.mockResolvedValue({ indexes: [], foreignKeys: [], ddl: "CREATE TABLE" });
    await DATABASE_TOOLS.database_schema({ table: "users" }, context);
    expect(mocks.api.tableDetails).toHaveBeenLastCalledWith("c1", "public", "users");
    await DATABASE_TOOLS.database_schema({ table: "audit.users" }, context);
    expect(mocks.api.tableDetails).toHaveBeenLastCalledWith("c1", "audit", "users");
    await expect(DATABASE_TOOLS.database_schema({ table: "x" }, context)).rejects.toThrow(
      "No table",
    );
  });

  it("queries read-only without asking, with a limit", async () => {
    mocks.api.read.mockResolvedValue(result({ columns: ["id", "note"], rows: [[1, null]] }));
    const text = await DATABASE_TOOLS.database_query({ sql: "SELECT 1", limit: 9999 }, context);
    expect(text).toBe("1 row:\nid | note\n1 | NULL");
    expect(mocks.api.read).toHaveBeenCalledWith("c1", "SELECT 1", 500);
    expect(mocks.api.run).not.toHaveBeenCalled();
    expect(mocks.approve).not.toHaveBeenCalled();
    mocks.api.read.mockResolvedValue(result({ error: "no such table" }));
    await expect(DATABASE_TOOLS.database_query({ sql: "SELECT 2" }, context)).rejects.toThrow(
      "no such table",
    );
  });

  it("changes nothing until the user allows it", async () => {
    mocks.approve.mockResolvedValue(false);
    const sql = "DELETE FROM users; DELETE FROM audit.log; DROP TABLE x";
    const refused = await DATABASE_TOOLS.database_execute({ sql }, context);
    expect(refused).toContain("did not allow");
    expect(mocks.api.run).not.toHaveBeenCalled();
    expect(mocks.approve.mock.calls[0][1]).toMatchObject({
      code: sql,
      description: "On shop, ada@localhost:5432/shop",
    });

    mocks.approve.mockResolvedValue(true);
    mocks.api.run.mockResolvedValue([result({ affected: 3 }), result({ error: "locked" })]);
    const text = await DATABASE_TOOLS.database_execute({ sql }, context);
    expect(text).toBe("1. 3 rows changed.\n2. Failed: locked\n1 more did not run.");
    expect(mocks.api.closeConsole).toHaveBeenCalledTimes(1);
  });

  it("does not even ask for a read-only database", async () => {
    mocks.connections = [{ ...shop, target: { ...shop.target, readOnly: true } }];
    await expect(
      DATABASE_TOOLS.database_execute({ sql: "DELETE FROM users" }, context),
    ).rejects.toThrow("read-only");
    expect(mocks.approve).not.toHaveBeenCalled();
  });

  it("says why a database cannot be opened", async () => {
    mocks.live.byId = { c1: { state: "failed", schemas: [], error: "refused" } };
    await expect(DATABASE_TOOLS.database_query({ sql: "SELECT 1" }, context)).rejects.toThrow(
      "Could not open shop: refused",
    );
  });
});

describe("resultText", () => {
  it("keeps one line per row and shortens long values", () => {
    const text = resultText(
      result({
        columns: ["a", "b"],
        rows: [
          ["x\ny|z", { kind: "blob", preview: "00", size: 9 }],
          ["l".repeat(1000), 1],
        ],
        truncated: true,
      }),
    );
    expect(text).toContain("First 2 rows, there are more:");
    expect(text).toContain("x\\ny\\|z | (binary, 9 bytes)");
    expect(text.length).toBeLessThan(450);
  });
});
