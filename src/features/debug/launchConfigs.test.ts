import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  startAndWait: vi.fn(),
  startSession: vi.fn(),
  error: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("sonner", () => ({ toast: { error: mocks.error } }));
vi.mock("@/shared/stores/runStack", () => ({ startAndWait: mocks.startAndWait }));
vi.mock("@/shared/stores/runConfig", () => ({
  useRunConfigStore: { getState: () => ({ workspaceRoot: "/p" }) },
}));
vi.mock("@/shared/stores/editor", () => ({
  useEditorStore: {
    getState: () => ({
      activeTabId: "a",
      tabs: [{ id: "a", kind: "file", path: "/p/src/app.ts" }],
    }),
  },
}));
vi.mock("./store", () => ({
  useDebugStore: { getState: () => ({ startSession: mocks.startSession }) },
}));

const { startLaunchConfig } = await import("./launchConfigs");

const config = {
  name: "API",
  command: "node /p/src/app.ts",
  env: {},
  autostart: false,
  autoRestart: false,
  debug: { adapter: "node", request: "launch" },
};

beforeEach(() => vi.clearAllMocks());

describe("startLaunchConfig", () => {
  it("reads the configs for the open file and runs the pre-launch task first", async () => {
    mocks.invoke.mockResolvedValue([
      { name: "API", config, preLaunchTask: "npm: build", reason: null },
    ]);
    mocks.startAndWait.mockResolvedValue(null);

    await startLaunchConfig("API");

    expect(mocks.invoke).toHaveBeenCalledWith("run_launch_configs", {
      workspaceRoot: "/p",
      activeFile: "/p/src/app.ts",
    });
    expect(mocks.startAndWait).toHaveBeenCalledWith("npm: build");
    expect(mocks.startSession).toHaveBeenCalledWith(config);
  });

  it("does not debug when the pre-launch task fails", async () => {
    mocks.invoke.mockResolvedValue([
      { name: "API", config, preLaunchTask: "npm: build", reason: null },
    ]);
    mocks.startAndWait.mockResolvedValue("npm: build stopped with code 2 before it was ready.");

    await startLaunchConfig("API");

    expect(mocks.startSession).not.toHaveBeenCalled();
    expect(mocks.error).toHaveBeenCalledWith("npm: build did not pass, so API was not started", {
      description: "npm: build stopped with code 2 before it was ready.",
    });
  });

  it("names the reason a configuration cannot run", async () => {
    mocks.invoke.mockResolvedValue([
      { name: "Web", config: null, preLaunchTask: null, reason: "Pragma has no debugger." },
    ]);

    await startLaunchConfig("Web");

    expect(mocks.startSession).not.toHaveBeenCalled();
    expect(mocks.error).toHaveBeenCalledWith("Web cannot be debugged", {
      description: "Pragma has no debugger.",
    });
  });
});
