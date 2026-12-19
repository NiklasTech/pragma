import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  languages: [] as { language: string; percentage: number }[] | Error,
  installed: {} as Record<string, boolean>,
  docker: {} as Record<string, unknown> | Error,
  databases: [] as string[],
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (command: string, args: { language?: string }) => {
    if (command === "lsp_detect_project_languages") {
      if (mocks.languages instanceof Error) throw mocks.languages;
      return mocks.languages;
    }
    if (command === "lsp_check_server") return mocks.installed[args.language ?? ""] ?? false;
    if (command === "docker_runtime_info") {
      if (mocks.docker instanceof Error) throw mocks.docker;
      return mocks.docker;
    }
    throw new Error(`unexpected ${command}`);
  }),
}));
vi.mock("./codeTools", () => ({ CODE_TOOLS: { lsp_hover: vi.fn(), lsp_rename: vi.fn() } }));
vi.mock("./databaseTools", () => ({
  agentDatabases: () => mocks.databases,
  DATABASE_TOOLS: { database_query: vi.fn() },
}));
vi.mock("./dockerTools", () => ({ DOCKER_TOOLS: { docker_list: vi.fn() } }));

import { hiddenTools } from "./availability";

const context = { sessionId: "s1", requestId: "r1", cwd: "/repo", rootPath: "/repo" };
const noDocker = { available: false, version: "", compose_file: null };

async function hidden(): Promise<string[]> {
  return JSON.parse(await hiddenTools({}, context)) as string[];
}

describe("hiddenTools", () => {
  beforeEach(() => {
    mocks.languages = [{ language: "typescript", percentage: 80 }];
    mocks.installed = { typescript: true };
    mocks.docker = { available: true, version: "29.4.0", compose_file: null };
    mocks.databases = ["shop"];
  });

  it("hides nothing when a language server and Docker are there", async () => {
    expect(await hidden()).toEqual([]);
  });

  it("hides the language server tools when no project language has an installed server", async () => {
    mocks.installed = { typescript: false };
    expect(await hidden()).toEqual(["lsp_hover", "lsp_rename"]);
    mocks.languages = [{ language: "plaintext", percentage: 100 }];
    expect(await hidden()).toEqual(["lsp_hover", "lsp_rename"]);
  });

  it("hides the Docker tools only when there is no Docker at all", async () => {
    mocks.docker = noDocker;
    expect(await hidden()).toEqual(["docker_list"]);
    mocks.docker = { ...noDocker, version: "29.4.0" };
    expect(await hidden()).toEqual([]);
    mocks.docker = { ...noDocker, compose_file: "/repo/compose.yaml" };
    expect(await hidden()).toEqual([]);
  });

  it("hides the database tools until a database is connected", async () => {
    mocks.databases = [];
    expect(await hidden()).toEqual(["database_query"]);
  });

  it("keeps the tools when it cannot tell", async () => {
    mocks.languages = new Error("not a directory");
    mocks.docker = new Error("failed");
    expect(await hidden()).toEqual([]);
  });
});
