import { invoke } from "@tauri-apps/api/core";

import { readNumberInput, readStringInput } from "@/features/agent/toolInput";
import type { DockerContainer, RuntimeInfo } from "@/shared/stores/docker";
import { useDockerStore } from "@/shared/stores/docker";

import { requestSpawnApproval } from "../children/acpSpawn";
import { DOCKER_RESOURCE_TOOLS } from "./dockerResourceTools";
import { allowed } from "./processTools";
import type { PragmaToolContext, PragmaToolHandler } from "./types";

const DEFAULT_LINES = 100;
const COMPOSE_PROJECT = "com.docker.compose.project";
const COMPOSE_SERVICE = "com.docker.compose.service";

async function runtime(rootPath: string): Promise<RuntimeInfo> {
  return invoke<RuntimeInfo>("docker_runtime_info", { req: { workspaceRoot: rootPath } });
}

async function containers(): Promise<DockerContainer[]> {
  return invoke<DockerContainer[]>("docker_list_containers");
}

function label(container: DockerContainer): string {
  return container.names[0] ?? container.id.slice(0, 12);
}

/** The container a name, a full id or an id prefix of at least 4 characters points to. */
export function findContainer(
  list: readonly DockerContainer[],
  wanted: string,
): DockerContainer | undefined {
  const byName = list.find((c) => c.names.includes(wanted));
  if (byName) return byName;
  if (wanted.length < 4) return undefined;
  const byId = list.filter((c) => c.id.startsWith(wanted));
  return byId.length === 1 ? byId[0] : undefined;
}

async function requiredContainer(args: unknown): Promise<DockerContainer> {
  const wanted = readStringInput(args, "container").trim();
  if (!wanted) throw new Error("container is required");
  const list = await containers();
  const container = findContainer(list, wanted);
  if (!container) {
    const known = list.map(label).join(", ");
    throw new Error(`No container "${wanted}". Known: ${known || "none"}.`);
  }
  return container;
}

async function list(_args: unknown, context: PragmaToolContext): Promise<string> {
  const info = await runtime(context.rootPath);
  if (!info.available) {
    const reason = `No container runtime answers${info.daemon_error ? `: ${info.daemon_error}` : "."}`;
    const installed = info.installed_runtimes.map((r) => r.label).join(", ");
    return installed
      ? `${reason}\nInstalled: ${installed}. The user can start one from Pragma's Docker view.`
      : reason;
  }
  const all = await containers();
  const where = info.endpoint ? ` (${info.endpoint})` : "";
  const compose = info.compose_file
    ? `\nThe project's compose file: ${info.compose_file}, project ${info.compose_project_name ?? "unknown"}.`
    : "";
  if (all.length === 0) return `${info.runtime}${where} has no containers.${compose}`;
  const rows = all.map((c) => {
    const project = c.labels[COMPOSE_PROJECT];
    const service = c.labels[COMPOSE_SERVICE];
    const group = project ? `, compose ${project}${service ? `/${service}` : ""}` : "";
    return `- ${label(c)} (${c.state}, ${c.status}${group}): ${c.image}`;
  });
  return `Containers of ${info.runtime}${where}:\n${rows.join("\n")}${compose}`;
}

async function logs(args: unknown): Promise<string> {
  const container = await requiredContainer(args);
  const lines = Math.trunc(readNumberInput(args, "lines") ?? DEFAULT_LINES);
  const text = await invoke<string>("docker_container_logs", {
    req: { id: container.id, lines: Math.min(Math.max(lines, 1), 500) },
  });
  if (!text.trim()) return `${label(container)} (${container.state}) has no log output.`;
  return `${label(container)} (${container.state}), last lines:\n${text.trimEnd()}`;
}

function containerAction(
  tool: string,
  command: string,
  verb: string,
  done: string,
): PragmaToolHandler {
  return async (args, context) => {
    const container = await requiredContainer(args);
    if (!(await allowed(context, tool, args, `${verb} ${label(container)}`))) {
      return `The user did not allow it. ${label(container)} is unchanged.`;
    }
    await invoke(command, { req: { id: container.id } });
    void useDockerStore.getState().loadContainers();
    return `${done} ${label(container)}.`;
  };
}

const COMPOSE_COMMANDS: Record<string, string> = {
  up: "docker_compose_up",
  build: "docker_compose_build",
  restart: "docker_compose_restart",
  down: "docker_compose_down",
};

async function compose(args: unknown, context: PragmaToolContext): Promise<string> {
  const action = readStringInput(args, "action");
  const withBuild = action === "up" && (args as { build?: unknown } | null)?.build === true;
  const command = withBuild ? "docker_compose_up_build" : COMPOSE_COMMANDS[action];
  if (!command) throw new Error("action must be up, build, restart or down");
  const description = `docker compose ${action}${withBuild ? " --build" : ""}`;
  // Down removes the containers, so it asks even when agent actions are approved automatically.
  const permitted =
    action === "down"
      ? await requestSpawnApproval(context.sessionId, {
          toolCallId: context.requestId,
          toolName: "docker_compose",
          args,
          description,
        })
      : await allowed(context, "docker_compose", args, description);
  if (!permitted) return "The user did not allow it. Nothing changed.";
  const output = await invoke<string | null>(command, { req: { workspaceRoot: context.rootPath } });
  void useDockerStore.getState().loadContainers();
  return `${description} finished.${output?.trim() ? `\n${output.trim()}` : ""}`;
}

export const DOCKER_TOOLS: Record<string, PragmaToolHandler> = {
  docker_list: list,
  docker_logs: logs,
  docker_start: containerAction("docker_start", "docker_start_container", "Start", "Started"),
  docker_stop: containerAction("docker_stop", "docker_stop_container", "Stop", "Stopped"),
  docker_restart: containerAction(
    "docker_restart",
    "docker_restart_container",
    "Restart",
    "Restarted",
  ),
  docker_compose: compose,
  ...DOCKER_RESOURCE_TOOLS,
};
