import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { RunConfig, RunProcess } from "@/shared/stores/runConfig";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  approve: vi.fn(),
  autoApprove: "never",
  processes: [] as RunProcess[],
  startConfig: vi.fn(),
  stopProcess: vi.fn(),
  loadConfigs: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@/shared/stores/runConfig", () => ({
  useRunConfigStore: {
    getState: () => ({
      processes: mocks.processes,
      workspaceRoot: "/p",
      startConfig: mocks.startConfig,
      stopProcess: mocks.stopProcess,
      loadConfigs: mocks.loadConfigs,
    }),
  },
}));
vi.mock("@/shared/stores/settings", () => ({
  useSettingsStore: { getState: () => ({ ai: { yoloMode: false } }) },
}));
vi.mock("@/shared/stores/workspaceSettings/effective", () => ({
  getAgentSettings: () => ({ autoApprove: mocks.autoApprove }),
}));
vi.mock("../children/acpSpawn", () => ({ requestSpawnApproval: mocks.approve }));

const { PROCESS_TOOLS } = await import("./processTools");

const context = { sessionId: "me", requestId: "r1", cwd: "/p", rootPath: "/p" };

const config = (name: string, command: string, extra: Partial<RunConfig> = {}): RunConfig => ({
  name,
  command,
  env: {},
  autostart: false,
  autoRestart: false,
  ...extra,
});

const saved = [config("web", "npm run dev", { kind: "server" })];
const detected = [
  config("web", "pnpm run dev"),
  config("test", "npm run test", { kind: "task", cwd: "${workspaceRoot}/apps/api" }),
];

function process(
  id: string,
  name: string,
  status: RunProcess["status"],
  output: string[] = [],
): RunProcess {
  return {
    id,
    rootPath: "/p",
    configName: name,
    command: "",
    status,
    exitCode: status === "running" ? null : 0,
    output,
  };
}

describe("PROCESS_TOOLS", () => {
  beforeEach(() => {
    mocks.invoke.mockReset();
    mocks.invoke.mockImplementation(async (command: string) => {
      if (command === "run_list_configs") return saved;
      if (command === "run_detect_configs") return detected;
      return undefined;
    });
    mocks.approve.mockReset();
    mocks.startConfig.mockReset();
    mocks.stopProcess.mockReset();
    mocks.autoApprove = "never";
    mocks.processes = [process("p1", "web", "running")];
  });

  it("lists saved configs before detected ones, with kind, state and folder", async () => {
    await expect(PROCESS_TOOLS.process_list({}, context)).resolves.toBe(
      [
        "Processes of /p:",
        "- web (server, running): npm run dev",
        "- test (task, not running): npm run test in apps/api",
      ].join("\n"),
    );
  });

  it("names the known processes when the name is unknown", async () => {
    await expect(PROCESS_TOOLS.process_start({ name: "lint" }, context)).rejects.toThrow(
      'No process named "lint". Known: web, test.',
    );
  });

  it("asks before starting and starts nothing when the user says no", async () => {
    mocks.approve.mockResolvedValue(false);
    await expect(PROCESS_TOOLS.process_start({ name: "test" }, context)).resolves.toBe(
      "The user did not allow starting it. Nothing was started.",
    );
    expect(mocks.approve).toHaveBeenCalledWith(
      "me",
      expect.objectContaining({ toolName: "process_start", description: "npm run test" }),
    );
    expect(mocks.startConfig).not.toHaveBeenCalled();
  });

  it("runs a task without asking when all actions are approved and returns its exit code", async () => {
    mocks.autoApprove = "all";
    mocks.startConfig.mockImplementation(async () => {
      mocks.processes = [...mocks.processes, process("p2", "test", "stopped", ["ok 1", "ok 2"])];
      return "p2";
    });
    const result = await PROCESS_TOOLS.process_run_task({ name: "test" }, context);
    expect(mocks.approve).not.toHaveBeenCalled();
    expect(mocks.startConfig).toHaveBeenCalledWith(detected[1], "/p");
    expect(result).toMatch(/^test ended with exit code 0 after \d+s\.\nok 1\nok 2$/);
  });

  it("returns the end of the output, filtered when asked", async () => {
    mocks.processes = [
      process("p1", "web", "running", ["ready", "GET / 200", "error: boom", "GET /x 500"]),
    ];
    await expect(PROCESS_TOOLS.process_output({ name: "web", lines: 2 }, context)).resolves.toBe(
      "web (running), last 2 lines:\nerror: boom\nGET /x 500",
    );
    await expect(
      PROCESS_TOOLS.process_output({ name: "web", contains: "ERROR" }, context),
    ).resolves.toBe("web (running), last 1 lines:\nerror: boom");
  });

  it("stops a running process after the user allows it", async () => {
    mocks.approve.mockResolvedValue(true);
    await expect(PROCESS_TOOLS.process_stop({ name: "web" }, context)).resolves.toBe(
      "Stopped web.",
    );
    expect(mocks.stopProcess).toHaveBeenCalledWith("p1");
  });

  it("adds a process to run.json and refuses folders outside the project", async () => {
    mocks.approve.mockResolvedValue(true);
    await expect(
      PROCESS_TOOLS.process_add({ name: "docs", command: "npm run docs", folder: "../x" }, context),
    ).rejects.toThrow("folder must be a subfolder of the project");
    await expect(
      PROCESS_TOOLS.process_add(
        { name: "docs", command: "npm run docs", folder: "apps/docs/", kind: "task" },
        context,
      ),
    ).resolves.toBe("Saved docs: npm run docs. Start it with process_start.");
    const save = mocks.invoke.mock.calls.find(([command]) => command === "run_save_configs");
    expect(save?.[1].configs.at(-1)).toMatchObject({
      name: "docs",
      command: "npm run docs",
      cwd: "${workspaceRoot}/apps/docs",
      kind: "task",
    });
    expect(mocks.loadConfigs).toHaveBeenCalled();
  });
});
