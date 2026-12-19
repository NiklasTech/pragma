import { invoke } from "@tauri-apps/api/core";

import { isLspSupported } from "@/shared/lib/lsp-servers";
import type { RuntimeInfo } from "@/shared/stores/docker";

import { CODE_TOOLS } from "./codeTools";
import { agentDatabases, DATABASE_TOOLS } from "./databaseTools";
import { DOCKER_TOOLS } from "./dockerTools";
import type { PragmaToolContext } from "./types";

/** The bridge asks this before it lists the tools; never offered to agents as a tool. */
export const HIDDEN_TOOLS_REQUEST = "pragma_list_hidden_tools";

interface ProjectLanguage {
  language: string;
  percentage: number;
}

/** Whether a language of the folder has an installed language server; true when unknown. */
async function hasLanguageServer(folder: string): Promise<boolean> {
  try {
    const languages = await invoke<ProjectLanguage[]>("lsp_detect_project_languages", {
      projectRoot: folder,
    });
    const checks = languages
      .filter((item) => isLspSupported(item.language))
      .map((item) =>
        invoke<boolean>("lsp_check_server", { language: item.language }).catch(() => false),
      );
    return (await Promise.all(checks)).some(Boolean);
  } catch {
    return true;
  }
}

/** Whether Docker is there at all: a runtime that answers, its CLI or a compose file. */
async function hasDocker(folder: string): Promise<boolean> {
  try {
    const info = await invoke<RuntimeInfo>("docker_runtime_info", {
      req: { workspaceRoot: folder },
    });
    return info.available || info.version !== "" || info.compose_file !== null;
  } catch {
    return true;
  }
}

/** The built-in tools the session cannot use, as a JSON list of names for the bridge. */
export async function hiddenTools(_args: unknown, context: PragmaToolContext): Promise<string> {
  const [lsp, docker] = await Promise.all([hasLanguageServer(context.cwd), hasDocker(context.cwd)]);
  return JSON.stringify([
    ...(lsp ? [] : Object.keys(CODE_TOOLS)),
    ...(docker ? [] : Object.keys(DOCKER_TOOLS)),
    ...(agentDatabases(context.rootPath).length > 0 ? [] : Object.keys(DATABASE_TOOLS)),
  ]);
}
