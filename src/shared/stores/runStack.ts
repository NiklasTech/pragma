import { useRunConfigStore, type RunConfig, type RunProcess } from "./runConfig";

/** A server that prints no address counts as ready once it has run this long. */
const SERVER_SETTLE_MS = 3000;

/** The configs to start for `targets`, every dependency before the process that waits for it. */
export function startOrder(
  configs: readonly RunConfig[],
  targets: readonly string[],
): { order: RunConfig[] } | { error: string } {
  const byName = new Map(configs.map((config) => [config.name, config]));
  const order: RunConfig[] = [];
  const done = new Set<string>();
  const visiting: string[] = [];

  const visit = (name: string, waiter: string | null): string | null => {
    if (done.has(name)) return null;
    const config = byName.get(name);
    if (!config) {
      return waiter
        ? `${waiter} waits for ${name}, which is not a process of this project.`
        : `${name} is not a process of this project.`;
    }
    if (visiting.includes(name)) {
      const loop = [...visiting.slice(visiting.indexOf(name)), name];
      return `These processes wait for each other: ${loop.join(" → ")}.`;
    }
    visiting.push(name);
    for (const dependency of config.dependsOn ?? []) {
      const error = visit(dependency, name);
      if (error) return error;
    }
    visiting.pop();
    done.add(name);
    order.push(config);
    return null;
  };

  for (const target of targets) {
    const error = visit(target, null);
    if (error) return { error };
  }
  return { order };
}

export interface StackRunner {
  /** Starts the config and returns its process id, or nothing when it could not start. */
  start: (config: RunConfig) => Promise<string | undefined>;
  /** A server of this config already runs, so it needs no start. */
  isRunning: (config: RunConfig) => boolean;
  /** Resolves with an error sentence when the process stops before it is ready. */
  waitReady: (config: RunConfig, processId: string) => Promise<string | null>;
}

export type StackResult =
  | { ok: true; started: Map<string, string> }
  | { ok: false; error: string; failed?: string; started: Map<string, string> };

/**
 * Starts `targets` and what they wait for, in order. Each dependency must be ready before the next
 * process starts; the targets themselves are not waited for. Running servers are left as they are.
 */
export async function startInOrder(
  configs: readonly RunConfig[],
  targets: readonly string[],
  runner: StackRunner,
): Promise<StackResult> {
  const started = new Map<string, string>();
  const planned = startOrder(configs, targets);
  if ("error" in planned) return { ok: false, error: planned.error, started };

  for (const config of planned.order) {
    const isTarget = targets.includes(config.name);
    if (config.kind !== "task" && runner.isRunning(config)) continue;
    const processId = await runner.start(config);
    if (!processId) {
      return { ok: false, error: `${config.name} could not start.`, failed: config.name, started };
    }
    started.set(config.name, processId);
    if (isTarget) continue;
    const error = await runner.waitReady(config, processId);
    if (error) return { ok: false, error, failed: config.name, started };
  }
  return { ok: true, started };
}

function waitReady(config: RunConfig, processId: string): Promise<string | null> {
  const isTask = config.kind === "task";
  const check = (process: RunProcess | undefined, settled: boolean): string | null | undefined => {
    if (!process) return `${config.name} stopped before it was ready.`;
    if (process.status === "running") {
      return !isTask && (process.url || settled) ? null : undefined;
    }
    if (isTask && process.exitCode === 0) return null;
    const code = process.exitCode !== null ? ` with exit code ${process.exitCode}` : "";
    return isTask
      ? `${config.name} failed${code}, so what waits for it was not started.`
      : `${config.name} stopped${code} before it was ready.`;
  };
  const find = () => useRunConfigStore.getState().processes.find((p) => p.id === processId);

  return new Promise((resolve) => {
    let settled = false;
    let finish = (result: string | null) => resolve(result);
    const evaluate = () => {
      const result = check(find(), settled);
      if (result !== undefined) finish(result);
    };
    const unsubscribe = useRunConfigStore.subscribe(evaluate);
    const timer = isTask
      ? null
      : setTimeout(() => {
          settled = true;
          evaluate();
        }, SERVER_SETTLE_MS);
    finish = (result) => {
      unsubscribe();
      if (timer) clearTimeout(timer);
      resolve(result);
    };
    evaluate();
  });
}

function storeRunner(rootPath: string): StackRunner {
  return {
    start: (config) => useRunConfigStore.getState().startConfig(config, rootPath),
    isRunning: (config) =>
      useRunConfigStore
        .getState()
        .processes.some(
          (p) => p.rootPath === rootPath && p.configName === config.name && p.status === "running",
        ),
    waitReady,
  };
}

/**
 * Starts the config after the processes it waits for, in the open folder by default. `configs` are
 * that folder's processes; the open folder's are used when not given.
 */
export function startWithDependencies(
  config: RunConfig,
  rootPath?: string,
  configs?: readonly RunConfig[],
): Promise<StackResult> {
  const store = useRunConfigStore.getState();
  const root = rootPath ?? store.workspaceRoot;
  const known = configs ?? store.configs;
  const all = known.some((c) => c.name === config.name)
    ? known.map((c) => (c.name === config.name ? config : c))
    : [...known, config];
  return startInOrder(all, [config.name], storeRunner(root));
}

/**
 * Starts a process of the open folder, saved or detected, after what it waits for, and waits until
 * it is ready: a task has passed, a server is up. Resolves with an error sentence, or null.
 */
export async function startAndWait(name: string): Promise<string | null> {
  const known = () => {
    const { configs, detectedConfigs } = useRunConfigStore.getState();
    return [...configs, ...detectedConfigs];
  };
  // Processes are detected when the Processes view first shows; a task may not be known yet.
  if (!known().some((c) => c.name === name)) await useRunConfigStore.getState().detectConfigs();
  const store = useRunConfigStore.getState();
  const all = known();
  const config = all.find((c) => c.name === name);
  if (!config) return `There is no process or task named "${name}".`;
  const runner = storeRunner(store.workspaceRoot);
  const result = await startInOrder(all, [name], runner);
  if (!result.ok) return result.error;
  const processId = result.started.get(name);
  // A server that already runs needs no wait.
  return processId ? runner.waitReady(config, processId) : null;
}

/** Starts every server of the open folder that is not running yet, in the order they wait for. */
export function startAllServers(): Promise<StackResult> {
  const store = useRunConfigStore.getState();
  const servers = store.configs.filter((c) => c.kind !== "task").map((c) => c.name);
  return startInOrder(store.configs, servers, storeRunner(store.workspaceRoot));
}
