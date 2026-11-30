import { describe, expect, it } from "vite-plus/test";
import type { RunConfig, RunProcess } from "./runConfig";
import { pickAutostart } from "./runAutostart";

const config = (name: string, autostart: boolean): RunConfig => ({
  name,
  command: `npm run ${name}`,
  env: {},
  autostart,
  autoRestart: false,
});

const process = (
  configName: string,
  rootPath: string,
  status: RunProcess["status"],
): RunProcess => ({
  id: `${configName}-${rootPath}`,
  rootPath,
  configName,
  command: "",
  status,
  exitCode: null,
  output: [],
});

describe("pickAutostart", () => {
  it("starts autostart configs that are not running in this folder", () => {
    const configs = [
      config("db", true),
      config("web", true),
      config("test", false),
      config("api", true),
    ];
    const processes = [
      process("web", "/repo", "running"),
      process("api", "/other", "running"),
      process("db", "/repo", "stopped"),
    ];
    expect(pickAutostart(configs, processes, "/repo").map((c) => c.name)).toEqual(["db", "api"]);
  });
});
