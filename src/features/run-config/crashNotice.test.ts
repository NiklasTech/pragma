import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
vi.mock("@/features/ai/notifications/notifier", () => ({ showSystemNotification: vi.fn() }));

import type { RunConfig, RunProcess } from "@/shared/stores/runConfig";
import { crashedServers } from "./crashNotice";

const run = (id: string, status: RunProcess["status"], configName = id): RunProcess => ({
  id,
  rootPath: "/r",
  configName,
  command: "npm run dev",
  status,
  exitCode: status === "failed" ? 1 : null,
  output: [],
});

const config = (name: string, patch: Partial<RunConfig> = {}): RunConfig => ({
  name,
  command: "npm run dev",
  env: {},
  autostart: false,
  autoRestart: false,
  ...patch,
});

describe("crashedServers", () => {
  it("reports a server that went from running to failed", () => {
    const crashes = crashedServers(
      [run("dev", "running")],
      [run("dev", "failed")],
      [config("dev")],
    );
    expect(crashes.map((c) => [c.process.id, c.restarting])).toEqual([["dev", false]]);
  });

  it("says when auto-restart brings it back", () => {
    const crashes = crashedServers(
      [run("dev", "running")],
      [run("dev", "failed")],
      [config("dev", { autoRestart: true })],
    );
    expect(crashes[0]?.restarting).toBe(true);
  });

  it("leaves out failed tasks, failures that were already shown and starts that failed", () => {
    expect(
      crashedServers(
        [run("test", "running"), run("api", "failed")],
        [run("test", "failed"), run("api", "failed"), run("new", "failed")],
        [config("test", { kind: "task" })],
      ),
    ).toEqual([]);
  });
});
