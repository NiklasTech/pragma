import type { RunConfig } from "@/shared/stores/runConfig";

/** The command as a terminal in the project folder runs it; one of a subfolder goes there first. */
export function commandFrom(
  config: Pick<RunConfig, "command" | "cwd">,
  rootPath: string,
  windows: boolean,
): string {
  const { cwd, command } = config;
  if (!cwd || cwd === rootPath || !cwd.startsWith(rootPath)) return command;
  const folder = cwd.slice(rootPath.length).replace(/^[\\/]+/, "");
  // PowerShell 5 knows no "&&".
  return `cd "${folder}" ${windows ? ";" : "&&"} ${command}`;
}
