import { describe, expect, it } from "vite-plus/test";

import { parseConnectionUrl } from "./connectionUrl";
import { describeTarget, quoteName, tableInSql } from "./engines";
import type { ServerTarget } from "./types";

const server = (change: Partial<ServerTarget> = {}): ServerTarget => ({
  engine: "postgres",
  host: "localhost",
  port: 5432,
  user: "ada",
  database: "shop",
  tls: "prefer",
  readOnly: false,
  ...change,
});

describe("names in SQL", () => {
  it("quotes only when needed, the way the engine does", () => {
    expect(quoteName("sqlite", "users")).toBe("users");
    expect(quoteName("sqlite", 'a "b')).toBe('"a ""b"');
    expect(quoteName("mysql", "order")).toBe("`order`");
    expect(quoteName("mysql", "a`b")).toBe("`a``b`");
    expect(quoteName("postgres", "Users")).toBe('"Users"');
  });

  it("names the schema unless it is the default one", () => {
    expect(tableInSql(server(), "public", "users")).toBe("users");
    expect(tableInSql(server(), "audit", "log")).toBe("audit.log");
    const mysql = server({ engine: "mysql" });
    expect(tableInSql(mysql, "shop", "users")).toBe("users");
    expect(tableInSql({ ...mysql, database: "" }, "shop", "users")).toBe("shop.users");
  });

  it("describes where a database is, without the password", () => {
    expect(describeTarget(server())).toBe("ada@localhost:5432/shop");
  });
});

describe("parseConnectionUrl", () => {
  it("reads every part", () => {
    expect(
      parseConnectionUrl("postgres://ada:p%40ss@db.example.com:6543/shop?sslmode=require"),
    ).toEqual({
      target: server({ host: "db.example.com", port: 6543, tls: "require" }),
      password: "p@ss",
    });
  });

  it("fills in what is missing", () => {
    expect(parseConnectionUrl("mysql://localhost")).toEqual({
      target: server({ engine: "mysql", port: 3306, user: "root", database: "" }),
      password: null,
    });
  });

  it("takes drivers in the scheme, port 80 and IPv6", () => {
    expect(parseConnectionUrl("postgresql+psycopg://ada@localhost/shop")?.target).toEqual(server());
    expect(parseConnectionUrl("mysql://a@h:80/x")?.target.port).toBe(80);
    expect(parseConnectionUrl("postgres://a@[::1]:5432/x")?.target.host).toBe("::1");
  });

  it("refuses other addresses", () => {
    for (const text of [
      "",
      "https://example.com",
      "file:./dev.db",
      "postgres://",
      "localhost:5432",
    ]) {
      expect(parseConnectionUrl(text)).toBeNull();
    }
  });
});
