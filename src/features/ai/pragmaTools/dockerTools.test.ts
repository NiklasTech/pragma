import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { DockerContainer } from "@/shared/stores/docker";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  approve: vi.fn(),
  autoApprove: "never",
  loadContainers: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@/shared/stores/docker", () => ({
  useDockerStore: { getState: () => ({ loadContainers: mocks.loadContainers }) },
}));
vi.mock("@/shared/stores/settings", () => ({
  useSettingsStore: { getState: () => ({ ai: { yoloMode: false } }) },
}));
vi.mock("@/shared/stores/workspaceSettings/effective", () => ({
  getAgentSettings: () => ({ autoApprove: mocks.autoApprove }),
}));
vi.mock("../children/acpSpawn", () => ({ requestSpawnApproval: mocks.approve }));

const { DOCKER_TOOLS, findContainer } = await import("./dockerTools");

const context = { sessionId: "me", requestId: "r1", cwd: "/p", rootPath: "/p" };

const db: DockerContainer = {
  id: "3f2a9c11aa",
  names: ["app-db-1"],
  image: "postgres:16",
  status: "Up 2 minutes",
  state: "running",
  labels: { "com.docker.compose.project": "app", "com.docker.compose.service": "db" },
  ports: [],
  health: null,
};

const runtime = {
  runtime: "docker",
  binary_path: "docker",
  version: "27",
  available: true,
  daemon_error: null,
  endpoint: "OrbStack",
  compose_available: true,
  compose_file: "compose.yaml",
  compose_project_name: "app",
  installed_runtimes: [],
};

function answer(replies: Record<string, unknown>) {
  mocks.invoke.mockImplementation(async (command: string) => replies[command]);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.autoApprove = "never";
});

describe("findContainer", () => {
  it("finds by name or a unique id prefix of four or more characters", () => {
    const other = { ...db, id: "3f2b00", names: ["web"] };
    expect(findContainer([db, other], "app-db-1")).toBe(db);
    expect(findContainer([db, other], "3f2a")).toBe(db);
    expect(findContainer([db, other], "3f2")).toBeUndefined();
    expect(findContainer([db, other], "3f")).toBeUndefined();
  });
});

describe("DOCKER_TOOLS", () => {
  it("lists containers with state and compose service, or says no runtime answers", async () => {
    answer({ docker_runtime_info: runtime, docker_list_containers: [db] });
    const text = await DOCKER_TOOLS.docker_list({}, context);
    expect(text).toContain("- app-db-1 (running, Up 2 minutes, compose app/db): postgres:16");
    expect(text).toContain("OrbStack");

    answer({ docker_runtime_info: { ...runtime, available: false, daemon_error: "not running" } });
    expect(await DOCKER_TOOLS.docker_list({}, context)).toBe(
      "No container runtime answers: not running",
    );
  });

  it("names the installed runtimes the user can start when none answers", async () => {
    answer({
      docker_runtime_info: {
        ...runtime,
        available: false,
        daemon_error: "not running",
        installed_runtimes: [
          { id: "orbstack", label: "OrbStack" },
          { id: "colima", label: "Colima" },
        ],
      },
    });
    expect(await DOCKER_TOOLS.docker_list({}, context)).toBe(
      "No container runtime answers: not running\nInstalled: OrbStack, Colima. The user can start one from Pragma's Docker view.",
    );
  });

  it("reads the end of a container's log", async () => {
    answer({ docker_list_containers: [db], docker_container_logs: "ready to accept\n" });
    expect(await DOCKER_TOOLS.docker_logs({ container: "app-db-1", lines: 20 }, context)).toBe(
      "app-db-1 (running), last lines:\nready to accept",
    );
    expect(mocks.invoke).toHaveBeenCalledWith("docker_container_logs", {
      req: { id: db.id, lines: 20 },
    });
  });

  it("asks before stopping and changes nothing when the user says no", async () => {
    answer({ docker_list_containers: [db] });
    mocks.approve.mockResolvedValue(false);
    const text = await DOCKER_TOOLS.docker_stop({ container: "app-db-1" }, context);
    expect(text).toContain("did not allow");
    expect(mocks.invoke).not.toHaveBeenCalledWith("docker_stop_container", expect.anything());
  });

  it("asks before compose down even when all actions are approved", async () => {
    mocks.autoApprove = "all";
    answer({ docker_compose_up: "", docker_compose_down: undefined });
    mocks.approve.mockResolvedValue(true);
    await DOCKER_TOOLS.docker_compose({ action: "up" }, context);
    expect(mocks.approve).not.toHaveBeenCalled();
    await DOCKER_TOOLS.docker_compose({ action: "down" }, context);
    expect(mocks.approve).toHaveBeenCalledTimes(1);
    expect(mocks.invoke).toHaveBeenCalledWith("docker_compose_down", {
      req: { workspaceRoot: "/p" },
    });
  });
});
