import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { findSession, newSession, nextSessionId } from "./debugSessions";

const client = vi.hoisted(() => ({
  dapStackTrace: vi.fn(),
  dapScopes: vi.fn(),
  dapContinue: vi.fn(),
  dapStop: vi.fn(),
  dapSetBreakpoints: vi.fn(),
}));
vi.mock("./client", () => client);
vi.mock("@/shared/stores/sync/crossWindowSync", () => ({
  crossWindowSync: (_name: string, _scope: string) => (init: unknown) => init,
}));
vi.mock("@/shared/layout/store", () => ({ useLayoutStore: { getState: () => ({}) } }));
vi.mock("@/shared/stores/runConfig", () => ({
  envFilesOf: () => [],
  useRunConfigStore: { getState: () => ({}) },
}));

const { useDebugStore } = await import("./store");

const frame = (id: number, line: number) => ({
  id,
  name: `f${id}`,
  line,
  column: 1,
  source: { path: "/p/app.js" },
});

beforeEach(() => {
  vi.clearAllMocks();
  client.dapScopes.mockResolvedValue([]);
  useDebugStore.setState({ ...useDebugStore.getInitialState() });
});

describe("debug session helpers", () => {
  it("selects the newest other session after one ends", () => {
    const sessions = { "2": newSession("2", "a", "node"), "10": newSession("10", "b", "node") };
    expect(nextSessionId(sessions, "2")).toBe("10");
    expect(nextSessionId(sessions, "10")).toBe("2");
    expect(nextSessionId({ "2": sessions["2"] }, "2")).toBeNull();
  });

  it("finds a session by name, else the selected one", () => {
    const sessions = {
      "1": newSession("1", "api", "node"),
      "2": newSession("2", "worker", "node"),
    };
    expect(findSession(sessions, "worker", "1")?.id).toBe("2");
    expect(findSession(sessions, "", "1")?.id).toBe("1");
    expect(findSession(sessions, "nope", "1")).toBeUndefined();
  });
});

describe("several debug sessions", () => {
  it("keeps each session's pause apart and shows the selected one", async () => {
    const store = () => useDebugStore.getState();
    store().handleStatusEvent({ sessionId: "1", status: "starting", name: "api" });
    store().handleStatusEvent({ sessionId: "1", status: "running" });
    store().handleStatusEvent({ sessionId: "2", status: "starting", name: "worker" });
    store().handleStatusEvent({ sessionId: "2", status: "running" });
    expect(store().activeSessionId).toBe("2");

    client.dapStackTrace.mockResolvedValueOnce([frame(5, 3)]);
    store().handleDapEvent({
      sessionId: "1",
      event: "stopped",
      body: { reason: "breakpoint", threadId: 1 },
    });
    await vi.waitFor(() => expect(store().sessions["1"].frames).toHaveLength(1));
    expect(client.dapStackTrace).toHaveBeenCalledWith("1", 1);
    expect(store().isStopped).toBe(false);
    expect(store().frames).toEqual([]);

    store().selectSession("1");
    expect(store().sessionName).toBe("api");
    expect(store().isStopped).toBe(true);
    expect(store().frames[0].line).toBe(3);

    await store().continueSession();
    expect(client.dapContinue).toHaveBeenCalledWith("1", 1);

    store().handleStatusEvent({ sessionId: "1", status: "stopped" });
    expect(store().activeSessionId).toBe("2");
    expect(store().sessionName).toBe("worker");
    store().handleStatusEvent({ sessionId: "2", status: "stopped" });
    expect(store().status).toBe("inactive");
    expect(store().sessions).toEqual({});
  });

  it("ignores events of sessions it does not know", () => {
    useDebugStore.getState().handleDapEvent({ sessionId: "9", event: "stopped", body: {} });
    expect(useDebugStore.getState().isStopped).toBe(false);
    expect(client.dapStackTrace).not.toHaveBeenCalled();
  });
});
