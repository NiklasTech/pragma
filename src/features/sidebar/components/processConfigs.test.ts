import { describe, expect, it } from "vite-plus/test";
import type { RunConfig } from "@/shared/stores/runConfig";
import { groupDetected } from "./processConfigs";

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
