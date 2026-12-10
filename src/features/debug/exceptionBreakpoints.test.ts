import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const { detailsFromInfo, loadExceptionMode, stoppedExceptionDetails, useDebugExceptions } =
  await import("./exceptionBreakpoints");

beforeEach(() => {
  vi.clearAllMocks();
  const items = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => items.set(key, value),
  });
  useDebugExceptions.setState({ mode: loadExceptionMode(), support: null, details: {} });
});

describe("exception breakpoints", () => {
  it("stops at uncaught exceptions by default and remembers the choice", async () => {
    expect(loadExceptionMode()).toEqual({ uncaught: true, all: false });
    await useDebugExceptions.getState().setMode({ uncaught: true, all: true });
    expect(loadExceptionMode()).toEqual({ uncaught: true, all: true });
    expect(invoke).not.toHaveBeenCalled();
  });

  it("sends a new choice to a running session and keeps its support", async () => {
    useDebugExceptions.setState({ support: { uncaught: true, all: true } });
    invoke.mockResolvedValue({ uncaught: true, all: false });
    await useDebugExceptions.getState().setMode({ uncaught: false, all: true });
    expect(invoke).toHaveBeenCalledWith("dap_set_exception_breakpoints", {
      mode: { uncaught: false, all: true },
    });
    expect(useDebugExceptions.getState().support).toEqual({ uncaught: true, all: false });
  });

  it("shows the stop event's text, then the adapter's exception info", async () => {
    invoke.mockResolvedValue({ exceptionId: "Error", typeName: null, message: "boom" });
    useDebugExceptions.getState().handleDapEvent({
      sessionId: "2",
      event: "stopped",
      body: { reason: "exception", threadId: 4, description: "Paused on exception", text: "x" },
    });
    expect(useDebugExceptions.getState().details["2"]).toEqual({ type: null, message: "x" });
    await vi.waitFor(() =>
      expect(useDebugExceptions.getState().details["2"]).toEqual({
        type: "Error",
        message: "boom",
      }),
    );
    expect(invoke).toHaveBeenCalledWith("dap_exception_info", { sessionId: "2", threadId: 4 });

    useDebugExceptions.getState().handleDapEvent({ sessionId: "2", event: "continued" });
    expect(useDebugExceptions.getState().details["2"]).toBeUndefined();
  });

  it("reads type and message from both kinds of answer", () => {
    expect(stoppedExceptionDetails({ description: "Paused on exception" })).toEqual({
      type: null,
      message: null,
    });
    expect(
      detailsFromInfo({ exceptionId: "ValueError", typeName: "ValueError", message: "bad" }),
    ).toEqual({ type: "ValueError", message: "bad" });
  });
});
