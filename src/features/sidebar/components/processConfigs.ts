import type { RunConfig, RunProcess, RunStatus } from "@/shared/stores/runConfig";

export function findConfigStatus(
  config: RunConfig,
  processes: RunProcess[],
): { status: RunStatus; processId: string | undefined; url?: string } {
  const matches = processes.filter((p) => p.configName === config.name);
  if (matches.length === 0) {
    return { status: "stopped", processId: undefined };
  }

  const running = matches.find((p) => p.status === "running");
  if (running) {
    return { status: "running", processId: running.id, url: running.url };
  }

  const failed = matches.find((p) => p.status === "failed");
  if (failed) {
    return { status: "failed", processId: failed.id };
  }

  return { status: "stopped", processId: matches[matches.length - 1]?.id };
}

export interface DetectedGroup {
  label: "Servers" | "Tasks";
  items: { config: RunConfig; index: number }[];
}

/** Detected configs split into servers and tasks, keeping their index for accept and reject. */
export function groupDetected(configs: RunConfig[]): DetectedGroup[] {
  const servers: DetectedGroup = { label: "Servers", items: [] };
  const tasks: DetectedGroup = { label: "Tasks", items: [] };
  configs.forEach((config, index) => {
    (config.kind === "task" ? tasks : servers).items.push({ config, index });
  });
  return [servers, tasks].filter((group) => group.items.length > 0);
}
