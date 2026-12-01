import type { RunConfig, RunProcess, RunStatus } from "@/shared/stores/runConfig";

export function findConfigStatus(
  config: RunConfig,
  processes: RunProcess[],
): { status: RunStatus; processId: string | undefined; url?: string; last?: RunProcess } {
  const matches = processes.filter((p) => p.configName === config.name);
  if (matches.length === 0) {
    return { status: "stopped", processId: undefined };
  }
  const last = matches[matches.length - 1];

  const running = matches.find((p) => p.status === "running");
  if (running) {
    return { status: "running", processId: running.id, url: running.url, last };
  }

  const failed = matches.find((p) => p.status === "failed");
  if (failed) {
    return { status: "failed", processId: failed.id, last };
  }

  return { status: "stopped", processId: last?.id, last };
}

/** `0.4s`, `12s`, `2m 05s`. */
export function formatDuration(ms: number): string {
  if (ms < 10_000) return `${(Math.max(ms, 0) / 1000).toFixed(1)}s`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

export interface TaskResult {
  outcome: "passed" | "failed" | "stopped";
  text: string;
}

/** How the last run of a task ended: passed, failed with its exit code, or stopped. */
export function taskResult(process: RunProcess | undefined): TaskResult | null {
  if (!process || process.status === "running") return null;
  const took =
    process.startedAt !== undefined && process.endedAt !== undefined
      ? formatDuration(process.endedAt - process.startedAt)
      : null;
  if (process.status === "failed") {
    const code = process.exitCode !== null ? ` with exit code ${process.exitCode}` : "";
    return { outcome: "failed", text: `failed${code}${took ? ` after ${took}` : ""}` };
  }
  if (process.exitCode === 0) {
    return { outcome: "passed", text: `passed${took ? ` in ${took}` : ""}` };
  }
  return { outcome: "stopped", text: `stopped${took ? ` after ${took}` : ""}` };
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
