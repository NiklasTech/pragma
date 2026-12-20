import { invoke } from "@tauri-apps/api/core";

import type { RunConfig } from "@/shared/stores/runConfig";

/** What the project itself defines: the folder's own commands first, then its other servers. */
export async function findServerCommands(rootPath: string, folder: string): Promise<RunConfig[]> {
  return invoke<RunConfig[]>("run_server_commands", { workspaceRoot: rootPath, folder }).catch(
    () => [],
  );
}

export const commandKey = (config: RunConfig): string => `${config.cwd ?? ""}\n${config.command}`;

/** A command the user typed, which runs in the given folder. */
export function typedCommand(command: string, folder: string): RunConfig {
  const text = command.trim();
  return { name: text, command: text, cwd: folder, env: {}, autostart: false, autoRestart: false };
}

/** The choice of last time first, so it stays visible when the project has many commands. */
export function withChoice(found: readonly RunConfig[], choice: readonly RunConfig[]): RunConfig[] {
  const known = new Set(choice.map(commandKey));
  return [...choice, ...found.filter((config) => !known.has(commandKey(config)))];
}

/** Preselects last time's choice, else the first server of the page's own folder. */
export function firstPick(
  commands: readonly RunConfig[],
  choice: readonly RunConfig[],
  folder: string,
): Set<string> {
  if (choice.length > 0) return new Set(choice.map(commandKey));
  const server = commands.find((config) => config.kind === "server" && config.cwd === folder);
  return new Set(server ? [commandKey(server)] : []);
}
