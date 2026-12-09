import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  loadRuntimeInfo: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("./docker", () => ({
  useDockerStore: {
    getState: () => ({ workspaceRoot: "/p", loadRuntimeInfo: mocks.loadRuntimeInfo }),
  },
}));

const { useDockerRuntimeStart } = await import("./dockerRuntimeStart");

const orbstack = { id: "orbstack", label: "OrbStack" };

beforeEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
  useDockerRuntimeStart.setState({ start: null, error: null });
});

describe("useDockerRuntimeStart", () => {
  it("starts the runtime, waits until its engine answers, then reconnects", async () => {
    vi.useFakeTimers();
    let answers = 0;
    mocks.invoke.mockImplementation(async (command: string) => {
      if (command === "docker_start_runtime") return undefined;
      answers += 1;
      return { available: answers >= 3 };
    });

    const done = useDockerRuntimeStart.getState().startRuntime(orbstack);
    await vi.advanceTimersByTimeAsync(0);
    expect(useDockerRuntimeStart.getState().start?.phase).toBe("waiting");
    await vi.advanceTimersByTimeAsync(4000);
    await done;

    expect(mocks.invoke).toHaveBeenCalledWith("docker_start_runtime", {
      req: { runtime: "orbstack" },
    });
    expect(answers).toBe(3);
    expect(mocks.loadRuntimeInfo).toHaveBeenCalledTimes(1);
    expect(useDockerRuntimeStart.getState()).toMatchObject({ start: null, error: null });
  });

  it("shows why the runtime did not start", async () => {
    mocks.invoke.mockRejectedValue("machine not found");

    await useDockerRuntimeStart.getState().startRuntime(orbstack);

    expect(useDockerRuntimeStart.getState()).toMatchObject({
      start: null,
      error: "machine not found",
    });
    expect(mocks.loadRuntimeInfo).not.toHaveBeenCalled();
  });

  it("gives up when the engine does not answer within three minutes", async () => {
    vi.useFakeTimers();
    mocks.invoke.mockImplementation(async (command: string) =>
      command === "docker_start_runtime" ? undefined : { available: false },
    );

    const done = useDockerRuntimeStart.getState().startRuntime(orbstack);
    await vi.advanceTimersByTimeAsync(182_000);
    await done;

    expect(useDockerRuntimeStart.getState().error).toBe(
      "OrbStack started, but its engine did not answer within 3 minutes.",
    );
  });

  it("ignores a second start while one runs", async () => {
    mocks.invoke.mockImplementation(() => new Promise(() => {}));
    void useDockerRuntimeStart.getState().startRuntime(orbstack);
    await useDockerRuntimeStart.getState().startRuntime({ id: "colima", label: "Colima" });

    expect(mocks.invoke).toHaveBeenCalledTimes(1);
  });
});
