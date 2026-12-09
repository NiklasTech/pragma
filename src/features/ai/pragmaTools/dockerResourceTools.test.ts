import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  approve: vi.fn(),
  loadContainers: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@/shared/stores/docker", () => ({
  useDockerStore: { getState: () => ({ loadContainers: mocks.loadContainers }) },
}));
vi.mock("../children/acpSpawn", () => ({ requestSpawnApproval: mocks.approve }));

const { DOCKER_RESOURCE_TOOLS } = await import("./dockerResourceTools");

const context = { sessionId: "me", requestId: "r1", cwd: "/p", rootPath: "/p" };

function answer(replies: Record<string, unknown>) {
  mocks.invoke.mockImplementation(async (command: string) => replies[command]);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("DOCKER_RESOURCE_TOOLS", () => {
  it("lists images, volumes and networks with size and use", async () => {
    answer({
      docker_list_images: [
        {
          id: "sha256:aa",
          tags: ["postgres:16"],
          size: 450_000_000,
          created: 0,
          containers: ["db"],
        },
        { id: "sha256:bbbbbbbbbbbbbbbb", tags: [], size: 2_000, created: 0, containers: [] },
      ],
      docker_list_volumes: [
        { name: "pgdata", driver: "local", size: 2_100_000, containers: ["db"] },
      ],
      docker_list_networks: [
        {
          id: "n1",
          name: "bridge",
          driver: "bridge",
          scope: "local",
          builtin: true,
          containers: [],
        },
      ],
    });

    expect(await DOCKER_RESOURCE_TOOLS.docker_images({}, context)).toBe(
      [
        "Images:\n- postgres:16 (450 MB, used by db)\n- <none> bbbbbbbbbbbb (2.0 kB, unused)",
        "Volumes:\n- pgdata (2.1 MB, used by db)",
        "Networks:\n- bridge (bridge, built in, unused)",
      ].join("\n\n"),
    );
  });

  it("always asks before removing and changes nothing when the user says no", async () => {
    mocks.approve.mockResolvedValue(false);
    const text = await DOCKER_RESOURCE_TOOLS.docker_remove(
      { kind: "volume", name: "pgdata" },
      context,
    );
    expect(text).toContain("did not allow");
    expect(mocks.approve).toHaveBeenCalledWith(
      "me",
      expect.objectContaining({
        description: "Remove volume pgdata",
      }),
    );
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it("removes once the user allows it", async () => {
    mocks.approve.mockResolvedValue(true);
    answer({ docker_remove_resource: undefined });
    expect(
      await DOCKER_RESOURCE_TOOLS.docker_remove({ kind: "container", name: "app-db-1" }, context),
    ).toBe("Removed container app-db-1.");
    expect(mocks.invoke).toHaveBeenCalledWith("docker_remove_resource", {
      req: { kind: "container", id: "app-db-1" },
    });
    expect(mocks.loadContainers).toHaveBeenCalled();
  });

  it("prunes after asking and reports what was freed", async () => {
    mocks.approve.mockResolvedValue(true);
    answer({ docker_prune: { removed: ["sha256:aa", "sha256:bb"], space_reclaimed: 3_000_000 } });
    expect(await DOCKER_RESOURCE_TOOLS.docker_prune({ kind: "image" }, context)).toBe(
      "Removed 2 unused images, freed 3.0 MB:\n- sha256:aa\n- sha256:bb",
    );
    expect(mocks.approve).toHaveBeenCalledTimes(1);
  });

  it("rejects unknown kinds", async () => {
    await expect(DOCKER_RESOURCE_TOOLS.docker_prune({ kind: "system" }, context)).rejects.toThrow(
      "kind must be",
    );
  });
});
