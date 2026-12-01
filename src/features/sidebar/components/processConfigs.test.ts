import { describe, expect, it } from "vite-plus/test";
import type { RunConfig, RunProcess } from "@/shared/stores/runConfig";
import { formatDuration, groupDetected, taskResult } from "./processConfigs";

const config = (name: string, kind?: RunConfig["kind"]): RunConfig => ({
  name,
  command: `npm run ${name}`,
  env: {},
  autostart: false,
  autoRestart: false,
  kind,
});

describe("groupDetected", () => {
  it("splits servers from tasks and keeps each config's index", () => {
    const groups = groupDetected([
      config("dev", "server"),
      config("test", "task"),
      config("serve"),
    ]);
    expect(groups).toEqual([
      {
        label: "Servers",
        items: [
          { config: config("dev", "server"), index: 0 },
          { config: config("serve"), index: 2 },
        ],
      },
      { label: "Tasks", items: [{ config: config("test", "task"), index: 1 }] },
    ]);
  });

  it("leaves out an empty group", () => {
    expect(groupDetected([config("lint", "task")]).map((g) => g.label)).toEqual(["Tasks"]);
  });
});

describe("taskResult", () => {
  const run = (patch: Partial<RunProcess>): RunProcess => ({
    id: "p",
    rootPath: "/r",
    configName: "test",
    command: "npm test",
    status: "stopped",
    exitCode: 0,
    output: [],
    startedAt: 1_000,
    endedAt: 4_250,
    ...patch,
  });

  it("says a task passed and how long it took", () => {
    expect(taskResult(run({}))).toEqual({ outcome: "passed", text: "passed in 3.3s" });
  });

  it("names the exit code of a failed task", () => {
    expect(taskResult(run({ status: "failed", exitCode: 2, endedAt: 1_400 }))).toEqual({
      outcome: "failed",
      text: "failed with exit code 2 after 0.4s",
    });
  });

  it("says stopped for a run the user ended, and nothing while it runs", () => {
    expect(taskResult(run({ exitCode: 143 }))?.outcome).toBe("stopped");
    expect(taskResult(run({ status: "running", endedAt: undefined }))).toBeNull();
    expect(taskResult(undefined)).toBeNull();
  });
});

describe("formatDuration", () => {
  it("shows tenths under ten seconds, then seconds and minutes", () => {
    expect(formatDuration(420)).toBe("0.4s");
    expect(formatDuration(12_400)).toBe("12s");
    expect(formatDuration(125_000)).toBe("2m 05s");
  });
});
