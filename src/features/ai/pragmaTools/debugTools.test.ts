import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  state: {} as Record<string, unknown>,
  approve: vi.fn(),
  evaluate: vi.fn(),
  toggleBreakpoint: vi.fn(),
  setBreakpointSettings: vi.fn(),
  stepOver: vi.fn(),
  stopSession: vi.fn(),
  loadVariables: vi.fn(),
  selectSession: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@/features/debug/client", () => ({ dapEvaluate: mocks.evaluate }));
vi.mock("@/features/debug/store", () => ({
  useDebugStore: {
    getState: () => mocks.state,
    subscribe: () => () => {},
  },
}));
vi.mock("@/shared/stores/runConfig", () => ({
  useRunConfigStore: { getState: () => ({ workspaceRoot: "/p", processes: [] }) },
}));
vi.mock("@/shared/stores/settings", () => ({
  useSettingsStore: { getState: () => ({ ai: { yoloMode: false } }) },
}));
vi.mock("@/shared/stores/workspaceSettings/effective", () => ({
  getAgentSettings: () => ({ autoApprove: "never" }),
}));
vi.mock("../children/acpSpawn", () => ({ requestSpawnApproval: mocks.approve }));

const { DEBUG_TOOLS, describeDebugState } = await import("./debugTools");
const { useDebugExceptions } = await import("@/features/debug/exceptionBreakpoints");

const context = { sessionId: "me", requestId: "r1", cwd: "/p", rootPath: "/p" };

const paused = () => ({
  status: "running",
  statusError: null,
  sessionName: "app.py",
  isStopped: true,
  stopReason: "breakpoint",
  frames: [
    { id: 1, name: "handler", line: 12, column: 1, source: { path: "/p/app.py" } },
    { id: 2, name: "<module>", line: 30, column: 1, source: { path: "/p/app.py" } },
    { id: 3, name: "run", line: 9, column: 1, source: { path: "<node_internals>/main" } },
  ],
  selectedFrameId: 1,
  scopes: { 1: [{ name: "Locals", variablesReference: 7, expensive: false }] },
  variables: {
    7: [
      { name: "count", value: "3", type: "int", variablesReference: 0 },
      { name: "user", value: "{'id': 1}", type: "dict", variablesReference: 9 },
    ],
  },
  breakpoints: { "/p/app.py": [12] },
  breakpointSettings: { "/p/app.py": { 12: { condition: "count > 2" } } },
  consoleEntries: [{ id: "1", kind: "output", text: "started\n" }],
  sessions: {},
  activeSessionId: "1",
  selectSession: mocks.selectSession,
  toggleBreakpoint: mocks.toggleBreakpoint,
  setBreakpointSettings: mocks.setBreakpointSettings,
  stepOver: mocks.stepOver,
  stopSession: mocks.stopSession,
  loadVariables: mocks.loadVariables,
  selectFrame: vi.fn(),
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.state = paused();
  useDebugExceptions.setState({
    mode: { uncaught: true, all: false },
    support: null,
    details: {},
  });
});

describe("describeDebugState", () => {
  it("shows where it paused, the stack, the locals with refs, breakpoints and console", () => {
    expect(describeDebugState(paused() as never, "/p")).toBe(
      [
        "app.py is paused (breakpoint) at app.py:12.",
        "Call stack:\n> handler (app.py:12)\n  <module> (app.py:30)\n  … 1 runtime frames",
        "Locals:\n- count: int = 3\n- user: dict = {'id': 1} [ref 9]",
        "Breakpoints:\n- app.py:12 if count > 2",
        "Stops on uncaught exceptions.",
        "Debug console:\nstarted",
      ].join("\n\n"),
    );
  });

  it("says when no session runs", () => {
    const idle = { ...paused(), status: "inactive", breakpoints: {}, consoleEntries: [] };
    expect(describeDebugState(idle as never, "/p")).toBe(
      "No debug session runs. Start one with debug_start.\n\nNo breakpoints.\n\nStops on uncaught exceptions.",
    );
  });
});

describe("DEBUG_TOOLS", () => {
  it("shows the exception the program stopped on", () => {
    useDebugExceptions.setState({
      details: { "1": { type: "ZeroDivisionError", message: "division by zero" } },
    });
    const text = describeDebugState({ ...paused(), stopReason: "exception" } as never, "/p");
    expect(text).toContain("Exception: ZeroDivisionError: division by zero");
  });

  it("sets where the program stops on exceptions without a file", async () => {
    expect(await DEBUG_TOOLS.debug_breakpoint({ exceptions: "all" }, context)).toBe(
      "Stops on all exceptions.",
    );
    expect(useDebugExceptions.getState().mode).toEqual({ uncaught: true, all: true });
    const { invoke } = await import("@tauri-apps/api/core");
    vi.mocked(invoke).mockResolvedValue({ uncaught: true, all: false });
    useDebugExceptions.setState({ support: { uncaught: true, all: false } });
    expect(await DEBUG_TOOLS.debug_breakpoint({ exceptions: "all" }, context)).toContain(
      "cannot do that",
    );
    await expect(DEBUG_TOOLS.debug_breakpoint({ exceptions: "some" }, context)).rejects.toThrow();
  });

  it("adds a breakpoint relative to the project, with a condition when given", async () => {
    mocks.state = { ...paused(), breakpoints: {} };
    expect(await DEBUG_TOOLS.debug_breakpoint({ file: "src/a.py", line: 4 }, context)).toBe(
      "Set a breakpoint at src/a.py:4.",
    );
    expect(mocks.toggleBreakpoint).toHaveBeenCalledWith("/p/src/a.py", 4);
    await DEBUG_TOOLS.debug_breakpoint({ file: "src/a.py", line: 5, condition: "x" }, context);
    expect(mocks.setBreakpointSettings).toHaveBeenCalledWith("/p/src/a.py", 5, { condition: "x" });
  });

  it("removes only a breakpoint that exists", async () => {
    const remove = { file: "app.py", action: "remove" };
    expect(await DEBUG_TOOLS.debug_breakpoint({ ...remove, line: 3 }, context)).toBe(
      "There is no breakpoint at app.py:3.",
    );
    await DEBUG_TOOLS.debug_breakpoint({ ...remove, line: 12 }, context);
    expect(mocks.toggleBreakpoint).toHaveBeenCalledWith("/p/app.py", 12);
  });

  it("steps and returns the new state, and asks before stopping", async () => {
    mocks.stepOver.mockImplementation(async () => {
      const frames = (mocks.state.frames as { line: number }[]).map((f) => ({ ...f, line: 13 }));
      mocks.state = { ...mocks.state, frames };
    });
    const text = await DEBUG_TOOLS.debug_control({ action: "step_over" }, context);
    expect(mocks.stepOver).toHaveBeenCalled();
    expect(text).toContain("is paused (breakpoint) at app.py:13.");

    mocks.approve.mockResolvedValue(false);
    expect(await DEBUG_TOOLS.debug_control({ action: "stop" }, context)).toContain("did not allow");
    expect(mocks.stopSession).not.toHaveBeenCalled();
  });

  it("evaluates in the selected frame after the user allowed it", async () => {
    mocks.approve.mockResolvedValue(true);
    mocks.evaluate.mockResolvedValue({ result: "6", type: "int", variablesReference: 0 });
    expect(await DEBUG_TOOLS.debug_evaluate({ expression: "count * 2" }, context)).toBe("6 (int)");
    expect(mocks.evaluate).toHaveBeenCalledWith("1", "count * 2", 1, "repl");
  });
});
