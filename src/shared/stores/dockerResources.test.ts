import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  loadContainers: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("./docker", () => ({
  useDockerStore: { getState: () => ({ loadContainers: mocks.loadContainers }) },
}));

const { useDockerResources } = await import("./dockerResources");

beforeEach(() => {
  vi.clearAllMocks();
  useDockerResources.setState({ images: [], volumes: [], networks: [], error: null });
});

describe("useDockerResources", () => {
  it("reloads the list after removing an image", async () => {
    const image = { id: "sha256:aa", tags: [], size: 1, created: 0, containers: [] };
    mocks.invoke.mockImplementation(async (command: string) =>
      command === "docker_list_images" ? [image] : undefined,
    );

    expect(await useDockerResources.getState().remove("image", "sha256:aa")).toBe(true);

    expect(mocks.invoke).toHaveBeenCalledWith("docker_remove_resource", {
      req: { kind: "image", id: "sha256:aa" },
    });
    expect(useDockerResources.getState().images).toEqual([image]);
  });

  it("reloads the containers after removing one", async () => {
    mocks.invoke.mockResolvedValue(undefined);
    await useDockerResources.getState().remove("container", "db");
    expect(mocks.loadContainers).toHaveBeenCalled();
  });

  it("keeps the engine's error when a removal fails", async () => {
    mocks.invoke.mockRejectedValue("volume is in use");
    expect(await useDockerResources.getState().remove("volume", "pgdata")).toBe(false);
    expect(useDockerResources.getState().error).toBe("volume is in use");
  });
});
