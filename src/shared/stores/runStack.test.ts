import { describe, expect, it } from "vite-plus/test";

import type { RunConfig } from "./runConfig";
import { startInOrder, startOrder, type StackRunner } from "./runStack";

function config(name: string, dependsOn: string[] = [], kind: "server" | "task" = "server") {
  return { name, command: name, env: {}, autostart: false, autoRestart: false, kind, dependsOn };
}

function runner(options: { running?: string[]; notReady?: Record<string, string> } = {}) {
  const calls: string[] = [];
  const fake: StackRunner = {
    start: async (item: RunConfig) => {
      calls.push(`start ${item.name}`);
      return `p-${item.name}`;
    },
    isRunning: (item) => options.running?.includes(item.name) ?? false,
    waitReady: async (item) => {
      calls.push(`wait ${item.name}`);
      return options.notReady?.[item.name] ?? null;
    },
  };
  return { fake, calls };
}

describe("startOrder", () => {
  it("puts every dependency before what waits for it, once", () => {
    const configs = [
      config("web", ["api"]),
      config("api", ["db", "migrate"]),
      config("db"),
      config("migrate", ["db"], "task"),
    ];
    const planned = startOrder(configs, ["web", "api"]);
    expect("order" in planned && planned.order.map((c) => c.name)).toEqual([
      "db",
      "migrate",
      "api",
      "web",
    ]);
  });

  it("names a loop and a missing dependency", () => {
    expect(startOrder([config("a", ["b"]), config("b", ["a"])], ["a"])).toEqual({
      error: "These processes wait for each other: a → b → a.",
    });
    expect(startOrder([config("web", ["db"])], ["web"])).toEqual({
      error: "web waits for db, which is not a process of this project.",
    });
  });
});

describe("startInOrder", () => {
  it("waits for each dependency but not for the process that was asked for", async () => {
    const { fake, calls } = runner();
    const result = await startInOrder([config("web", ["api"]), config("api")], ["web"], fake);
    expect(result.ok).toBe(true);
    expect(calls).toEqual(["start api", "wait api", "start web"]);
  });

  it("leaves a running server alone but runs a task again", async () => {
    const { fake, calls } = runner({ running: ["api", "migrate"] });
    await startInOrder(
      [config("web", ["api", "migrate"]), config("api"), config("migrate", [], "task")],
      ["web"],
      fake,
    );
    expect(calls).toEqual(["start migrate", "wait migrate", "start web"]);
  });

  it("stops at a dependency that is not ready and says which one", async () => {
    const { fake, calls } = runner({ notReady: { migrate: "migrate failed with exit code 1" } });
    const result = await startInOrder(
      [config("web", ["migrate"]), config("migrate", [], "task")],
      ["web"],
      fake,
    );
    expect(result).toMatchObject({
      ok: false,
      error: "migrate failed with exit code 1",
      failed: "migrate",
    });
    expect(calls).toEqual(["start migrate", "wait migrate"]);
  });
});
