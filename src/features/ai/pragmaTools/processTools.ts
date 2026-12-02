import { invoke } from "@tauri-apps/api/core";

import { readNumberInput, readStringInput } from "@/features/agent/toolInput";
import { useRunConfigStore, type RunConfig, type RunProcess } from "@/shared/stores/runConfig";
import { startWithDependencies } from "@/shared/stores/runStack";
import { useSettingsStore } from "@/shared/stores/settings";
import { getAgentSettings } from "@/shared/stores/workspaceSettings/effective";

import { requestSpawnApproval } from "../children/acpSpawn";
import type { PragmaToolContext, PragmaToolHandler } from "./types";

const DEFAULT_LINES = 100;
const MAX_LINES = 500;
const TASK_TAIL_LINES = 60;
const DEFAULT_TASK_SECONDS = 600;
// The MCP server gives up after 15 minutes; a task gets a little less.
const MAX_TASK_SECONDS = 840;
const POLL_MS = 250;

/** Saved configs first, then the detected ones that no saved config shadows by name. */
export async function projectConfigs(rootPath: string): Promise<RunConfig[]> {
  const [saved, detected] = await Promise.all([
    invoke<RunConfig[]>("run_list_configs", { workspaceRoot: rootPath }).catch(() => []),
    invoke<RunConfig[]>("run_detect_configs", { workspaceRoot: rootPath }).catch(() => []),
  ]);
  const names = new Set(saved.map((config) => config.name));
  return [...saved, ...detected.filter((config) => !names.has(config.name))];
}

function projectProcesses(rootPath: string, name: string): RunProcess[] {
  return useRunConfigStore
    .getState()
    .processes.filter((p) => p.rootPath === rootPath && p.configName === name);
}

function running(rootPath: string, name: string): RunProcess | undefined {
  return projectProcesses(rootPath, name).find((p) => p.status === "running");
}

function requiredName(args: unknown): string {
  const name = readStringInput(args, "name").trim();
  if (!name) throw new Error("name is required");
  return name;
}

async function findConfig(args: unknown, context: PragmaToolContext): Promise<RunConfig> {
  const name = requiredName(args);
  const configs = await projectConfigs(context.rootPath);
  const config = configs.find((item) => item.name === name);
  if (!config) {
    const known = configs.map((item) => item.name).join(", ");
    throw new Error(`No process named "${name}". Known: ${known || "none"}.`);
  }
  return config;
}

/// Starting, stopping and adding act in the project, so they ask like messaging an agent does.
function needsApproval(rootPath: string): boolean {
  if (useSettingsStore.getState().ai.yoloMode) return false;
  return getAgentSettings(rootPath).autoApprove !== "all";
}

export async function allowed(
  context: PragmaToolContext,
  toolName: string,
  args: unknown,
  description: string,
): Promise<boolean> {
  if (!needsApproval(context.rootPath)) return true;
  return requestSpawnApproval(context.sessionId, {
    toolCallId: context.requestId,
    toolName,
    args,
    description,
  });
}

async function startProcess(config: RunConfig, rootPath: string): Promise<RunProcess> {
  const result = await startWithDependencies(config, rootPath, await projectConfigs(rootPath));
  if (!result.ok && result.failed !== config.name) throw new Error(result.error);
  const processId = result.started.get(config.name);
  const process = useRunConfigStore.getState().processes.find((p) => p.id === processId);
  if (!processId || !process) {
    const tried = projectProcesses(rootPath, config.name);
    const failed = tried[tried.length - 1];
    throw new Error(failed?.output[failed.output.length - 1] ?? `Could not start ${config.name}.`);
  }
  return process;
}

async function listProcesses(_args: unknown, context: PragmaToolContext): Promise<string> {
  const configs = await projectConfigs(context.rootPath);
  if (configs.length === 0) return "The project has no processes. Add one with process_add.";
  const rows = configs.map((config) => {
    const state = running(context.rootPath, config.name) ? "running" : "not running";
    const folder = config.cwd ? ` in ${config.cwd.replace("${workspaceRoot}/", "")}` : "";
    return `- ${config.name} (${config.kind ?? "server"}, ${state}): ${config.command}${folder}`;
  });
  return `Processes of ${context.rootPath}:\n${rows.join("\n")}`;
}

async function start(args: unknown, context: PragmaToolContext): Promise<string> {
  const config = await findConfig(args, context);
  if (running(context.rootPath, config.name)) return `${config.name} is already running.`;
  if (!(await allowed(context, "process_start", args, config.command))) {
    return "The user did not allow starting it. Nothing was started.";
  }
  await startProcess(config, context.rootPath);
  return `Started ${config.name}: ${config.command}. Read its output with process_output.`;
}

async function stop(args: unknown, context: PragmaToolContext): Promise<string> {
  const name = requiredName(args);
  const process = running(context.rootPath, name);
  if (!process) return `${name} is not running.`;
  if (!(await allowed(context, "process_stop", args, process.command))) {
    return "The user did not allow stopping it. It keeps running.";
  }
  await useRunConfigStore.getState().stopProcess(process.id);
  return `Stopped ${name}.`;
}

async function restart(args: unknown, context: PragmaToolContext): Promise<string> {
  const config = await findConfig(args, context);
  if (!(await allowed(context, "process_restart", args, config.command))) {
    return "The user did not allow the restart. Nothing changed.";
  }
  const process = running(context.rootPath, config.name);
  if (process) await useRunConfigStore.getState().stopProcess(process.id);
  await startProcess(config, context.rootPath);
  return `Restarted ${config.name}.`;
}

function tail(lines: readonly string[], count: number, contains: string): string[] {
  const needle = contains.toLowerCase();
  const matching = needle ? lines.filter((line) => line.toLowerCase().includes(needle)) : lines;
  return matching.slice(-count);
}

async function output(args: unknown, context: PragmaToolContext): Promise<string> {
  const name = requiredName(args);
  const runs = projectProcesses(context.rootPath, name);
  const process = runs[runs.length - 1];
  if (!process) return `${name} has not run in this session yet. Start it with process_start.`;
  const count = Math.min(
    Math.max(Math.trunc(readNumberInput(args, "lines") ?? DEFAULT_LINES), 1),
    MAX_LINES,
  );
  const contains = readStringInput(args, "contains").trim();
  const lines = tail(process.output, count, contains);
  const state =
    process.status === "running"
      ? "running"
      : `${process.status}${process.exitCode !== null ? `, exit code ${process.exitCode}` : ""}`;
  if (lines.length === 0) {
    return `${name} (${state}) has ${contains ? `no lines containing "${contains}"` : "no output yet"}.`;
  }
  return `${name} (${state}), last ${lines.length} lines:\n${lines.join("\n")}`;
}

async function runTask(args: unknown, context: PragmaToolContext): Promise<string> {
  const config = await findConfig(args, context);
  if (running(context.rootPath, config.name)) {
    return `${config.name} is already running; read it with process_output.`;
  }
  if (!(await allowed(context, "process_run_task", args, config.command))) {
    return "The user did not allow running it. Nothing was started.";
  }
  const seconds = Math.min(
    Math.max(Math.trunc(readNumberInput(args, "timeout_seconds") ?? DEFAULT_TASK_SECONDS), 1),
    MAX_TASK_SECONDS,
  );
  const started = Date.now();
  const { id } = await startProcess(config, context.rootPath);
  const current = () => useRunConfigStore.getState().processes.find((p) => p.id === id);
  while (current()?.status === "running" && Date.now() - started < seconds * 1000) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  const process = current();
  const lines = tail(process?.output ?? [], TASK_TAIL_LINES, "").join("\n");
  const took = Math.round((Date.now() - started) / 1000);
  if (process?.status === "running") {
    return `${config.name} still runs after ${took}s; it keeps running. Check it with process_output.\n${lines}`;
  }
  return `${config.name} ended with exit code ${process?.exitCode ?? "unknown"} after ${took}s.\n${lines}`;
}

async function add(args: unknown, context: PragmaToolContext): Promise<string> {
  const name = requiredName(args);
  const command = readStringInput(args, "command").trim();
  if (!command) throw new Error("command is required");
  const kind = readStringInput(args, "kind") === "task" ? "task" : "server";
  const folder = readStringInput(args, "folder")
    .trim()
    .replace(/^\.(\/|$)/, "")
    .replace(/\/+$/, "");
  if (folder.split(/[\\/]/).includes("..") || folder.startsWith("/")) {
    throw new Error("folder must be a subfolder of the project");
  }
  const saved = await invoke<RunConfig[]>("run_list_configs", { workspaceRoot: context.rootPath });
  if (saved.some((config) => config.name === name)) {
    throw new Error(`A process named "${name}" already exists.`);
  }
  if (!(await allowed(context, "process_add", args, command))) {
    return "The user did not allow adding it. Nothing was saved.";
  }
  const config: RunConfig = {
    id: crypto.randomUUID(),
    name,
    command,
    cwd: folder ? `\${workspaceRoot}/${folder}` : undefined,
    env: {},
    autostart: false,
    autoRestart: false,
    kind,
  };
  await invoke("run_save_configs", {
    workspaceRoot: context.rootPath,
    configs: [...saved, config],
  });
  const store = useRunConfigStore.getState();
  if (store.workspaceRoot === context.rootPath) await store.loadConfigs();
  return `Saved ${name}: ${command}. Start it with process_start.`;
}

export const PROCESS_TOOLS: Record<string, PragmaToolHandler> = {
  process_list: listProcesses,
  process_start: start,
  process_stop: stop,
  process_restart: restart,
  process_output: output,
  process_run_task: runTask,
  process_add: add,
};
