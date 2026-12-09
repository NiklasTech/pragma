import { envFilesOf, type RunConfig } from "@/shared/stores/runConfig";

const ROOT = "${workspaceRoot}";

export interface RunConfigForm {
  name: string;
  command: string;
  /** Relative to the project folder; empty is the project folder itself. */
  folder: string;
  /** One `KEY=value` per line. */
  env: string;
  /** Env files, comma separated, relative to the folder. */
  envFiles: string;
  kind: "server" | "task";
  autostart: boolean;
  autoRestart: boolean;
  /** Names of the processes that must be ready first. */
  dependsOn: string[];
}

export type RunConfigFormErrors = Partial<Record<"name" | "command" | "env", string>>;

export function emptyForm(): RunConfigForm {
  return {
    name: "",
    command: "",
    folder: "",
    env: "",
    envFiles: "",
    kind: "server",
    autostart: false,
    autoRestart: false,
    dependsOn: [],
  };
}

export function formFromConfig(config: RunConfig): RunConfigForm {
  const cwd = config.cwd ?? "";
  const folder = cwd === ROOT ? "" : cwd.startsWith(`${ROOT}/`) ? cwd.slice(ROOT.length + 1) : cwd;
  return {
    name: config.name,
    command: config.command,
    folder,
    env: Object.entries(config.env)
      .map(([key, value]) => `${key}=${value}`)
      .join("\n"),
    envFiles: envFilesOf(config).join(", "),
    kind: config.kind ?? "server",
    autostart: config.autostart,
    autoRestart: config.autoRestart,
    dependsOn: config.dependsOn ?? [],
  };
}

/** `KEY=value` lines; blank lines and `#` comments are skipped. */
export function parseEnv(text: string): { env: Record<string, string>; error?: string } {
  const env: Record<string, string> = {};
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const separator = line.indexOf("=");
    const key = separator > 0 ? line.slice(0, separator).trim() : "";
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      return { env, error: `Line ${index + 1} needs the form KEY=value.` };
    }
    env[key] = line.slice(separator + 1);
  }
  return { env };
}

function isAbsolute(path: string): boolean {
  return path.startsWith("/") || path.startsWith("\\") || /^[A-Za-z]:[\\/]/.test(path);
}

/**
 * Checks the form and builds the config; `base` keeps fields the form does not show (id, icon,
 * debug). `takenNames` are the names of the other configs.
 */
export function configFromForm(
  form: RunConfigForm,
  base: RunConfig | null,
  takenNames: readonly string[],
): { config?: RunConfig; errors: RunConfigFormErrors } {
  const errors: RunConfigFormErrors = {};
  const name = form.name.trim();
  const command = form.command.trim();
  if (!name) errors.name = "Give the process a name.";
  else if (takenNames.includes(name)) errors.name = "Another process already has this name.";
  if (!command) errors.command = "Enter the command to run.";
  const { env, error } = parseEnv(form.env);
  if (error) errors.env = error;
  if (Object.keys(errors).length > 0) return { errors };

  const folder = form.folder
    .trim()
    .replace(/^\.([\\/]|$)/, "")
    .replace(/[\\/]+$/, "");
  const cwd = !folder ? undefined : isAbsolute(folder) ? folder : `${ROOT}/${folder}`;
  const dependsOn = form.dependsOn.filter((dependency) => takenNames.includes(dependency));
  const envFiles = form.envFiles
    .split(",")
    .map((file) => file.trim())
    .filter(Boolean);
  return {
    config: {
      ...base,
      id: base?.id ?? crypto.randomUUID(),
      name,
      command,
      cwd,
      env,
      // An empty list keeps a detected process from falling back to `.env`.
      envFiles: envFiles.length > 0 || base?.detect ? envFiles : undefined,
      kind: form.kind,
      autostart: form.autostart,
      autoRestart: form.autoRestart,
      dependsOn: dependsOn.length > 0 ? dependsOn : undefined,
    },
    errors,
  };
}
