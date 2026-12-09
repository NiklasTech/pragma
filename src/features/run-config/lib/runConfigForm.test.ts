import { describe, expect, it } from "vite-plus/test";
import type { RunConfig } from "@/shared/stores/runConfig";
import { configFromForm, emptyForm, formFromConfig, parseEnv } from "./runConfigForm";

const saved: RunConfig = {
  id: "web",
  name: "web: dev",
  command: "npm run dev",
  cwd: "${workspaceRoot}/apps/web",
  env: { PORT: "3000", DEBUG: "a=b" },
  autostart: true,
  autoRestart: false,
  icon: "terminal",
  kind: "server",
};

describe("formFromConfig", () => {
  it("shows the folder relative to the project and env as lines", () => {
    expect(formFromConfig(saved)).toEqual({
      name: "web: dev",
      command: "npm run dev",
      folder: "apps/web",
      env: "PORT=3000\nDEBUG=a=b",
      envFiles: "",
      kind: "server",
      autostart: true,
      autoRestart: false,
      dependsOn: [],
    });
  });
});

describe("configFromForm", () => {
  it("splits env files and keeps an empty list only for a detected process", () => {
    const form = { ...emptyForm(), name: "api", command: "node api.js" };
    const files = configFromForm({ ...form, envFiles: " .env , .env.local," }, null, []);
    expect(files.config?.envFiles).toEqual([".env", ".env.local"]);
    expect(configFromForm(form, null, []).config?.envFiles).toBeUndefined();
    const detected = { ...saved, detect: "package.json" };
    expect(formFromConfig(detected).envFiles).toBe(".env");
    expect(configFromForm(form, detected, []).config?.envFiles).toEqual([]);
  });

  it("keeps only dependencies that are other processes and drops an empty list", () => {
    const form = { ...emptyForm(), name: "web", command: "npm run dev" };
    const withDeps = configFromForm({ ...form, dependsOn: ["api", "gone"] }, null, ["api"]);
    expect(withDeps.config?.dependsOn).toEqual(["api"]);
    expect(configFromForm(form, null, ["api"]).config?.dependsOn).toBeUndefined();
  });

  it("round-trips a saved config and keeps fields the form does not show", () => {
    const { config, errors } = configFromForm(formFromConfig(saved), saved, []);
    expect(errors).toEqual({});
    expect(config).toEqual(saved);
  });

  it("builds a new config with an id, the project folder and a task kind", () => {
    const form = {
      ...emptyForm(),
      name: " test ",
      command: " pytest -q ",
      folder: "./",
      kind: "task" as const,
    };
    const { config } = configFromForm(form, null, ["dev"]);
    expect(config).toMatchObject({
      name: "test",
      command: "pytest -q",
      cwd: undefined,
      env: {},
      kind: "task",
    });
    expect(config?.id).toBeTruthy();
  });

  it("keeps a parent folder path instead of cutting its leading dot", () => {
    const form = { ...emptyForm(), name: "x", command: "make", folder: "../shared" };
    expect(configFromForm(form, null, []).config?.cwd).toBe("${workspaceRoot}/../shared");
  });

  it("keeps an absolute folder as it is", () => {
    const form = { ...emptyForm(), name: "x", command: "make", folder: "/srv/app/" };
    expect(configFromForm(form, null, []).config?.cwd).toBe("/srv/app");
  });

  it("reports a missing name or command, a taken name and a bad env line", () => {
    expect(configFromForm(emptyForm(), null, []).errors).toEqual({
      name: "Give the process a name.",
      command: "Enter the command to run.",
    });
    const form = { ...emptyForm(), name: "dev", command: "x", env: "OK=1\nnot valid" };
    expect(configFromForm(form, null, ["dev"]).errors).toEqual({
      name: "Another process already has this name.",
      env: "Line 2 needs the form KEY=value.",
    });
  });
});

describe("parseEnv", () => {
  it("skips blank lines and comments and keeps = in values", () => {
    expect(parseEnv("# db\nURL=postgres://x?a=b\n\n  KEY = v \n")).toEqual({
      env: { URL: "postgres://x?a=b", KEY: " v" },
    });
  });
});
