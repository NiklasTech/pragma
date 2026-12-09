import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { DockerContainer } from "./docker";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  loadContainers: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("./docker", () => ({
  useDockerStore: {
    getState: () => ({ workspaceRoot: "/repo", loadContainers: mocks.loadContainers }),
  },
}));

const { useDockerDetails } = await import("./dockerDetails");

function container(id: string, state: string): DockerContainer {
  return {
    id,
    names: [id],
    image: "alpine",
    state,
    status: state,
    labels: {},
    ports: [],
    health: null,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  useDockerDetails.setState({ stats: {}, services: [], serviceBusy: {}, error: null });
});

describe("useDockerDetails", () => {
  it("samples only the running containers", async () => {
    const sample = { id: "web", cpu_percent: 1, memory_used: 2, memory_limit: 3 };
    mocks.invoke.mockResolvedValue([sample]);

    await useDockerDetails
      .getState()
      .loadStats([container("web", "running"), container("old", "exited")]);

    expect(mocks.invoke).toHaveBeenCalledWith("docker_container_stats", { req: { ids: ["web"] } });
    expect(useDockerDetails.getState().stats).toEqual({ web: sample });
  });

  it("runs actions for two services at once and clears each when done", async () => {
    let finishWeb = () => {};
    mocks.invoke.mockImplementation(
      (_command: string, args: { req: { service: string } }) =>
        new Promise<void>((resolve) => {
          if (args.req.service === "web") finishWeb = resolve;
          else resolve();
        }),
    );

    const web = useDockerDetails.getState().runService("web", "restart");
    expect(useDockerDetails.getState().serviceBusy).toEqual({ web: "restart" });

    await useDockerDetails.getState().runService("worker", "down");
    expect(mocks.invoke).toHaveBeenCalledWith("docker_compose_service", {
      req: { workspaceRoot: "/repo", service: "worker", action: "down" },
    });
    expect(useDockerDetails.getState().serviceBusy).toEqual({ web: "restart" });

    finishWeb();
    await web;
    expect(useDockerDetails.getState().serviceBusy).toEqual({});
    expect(mocks.loadContainers).toHaveBeenCalledTimes(2);
  });

  it("keeps the error of a failed action", async () => {
    mocks.invoke.mockRejectedValue(new Error("no such service: db"));
    await useDockerDetails.getState().runService("db", "up");
    expect(useDockerDetails.getState().error).toBe("no such service: db");
  });
});
