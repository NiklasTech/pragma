import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { useEditorStore } from "@/shared/stores/editor";
import { useRunConfigStore, type RunConfig } from "@/shared/stores/runConfig";
import { detectLanguage } from "@/shared/lib/language";
import { useDebugStore } from "./store";

export interface DebugFileTarget {
  adapter: string;
  runtime: string;
}

export function debugTargetForLanguage(language: string | undefined): DebugFileTarget | null {
  switch (language) {
    case "python":
      return { adapter: "python", runtime: "python" };
    case "javascript":
    case "typescript":
      return { adapter: "node", runtime: "node" };
    case "rust":
      return { adapter: "lldb", runtime: "" };
    case "go":
      return { adapter: "go", runtime: "go run" };
    case "java":
      return { adapter: "java", runtime: "" };
    default:
      return null;
  }
}

/** Languages whose files run with the project's own runtime: its Python, TypeScript runner or cargo. */
const PROJECT_RUNTIME = new Set(["python", "typescript", "rust"]);

export function usesProjectRuntime(language: string | undefined): boolean {
  return !!language && PROJECT_RUNTIME.has(language);
}

interface DapFileTarget {
  adapter: string;
  command: string;
  cwd: string;
}

/** The debug configuration that runs `path` with the project's own runtime; throws the reason. */
export async function projectFileConfig(workspaceRoot: string, path: string): Promise<RunConfig> {
  const target = await invoke<DapFileTarget>("dap_file_config", {
    req: { workspaceRoot, file: path },
  });
  return {
    name: path.split(/[\\/]/).pop() ?? path,
    command: target.command,
    cwd: target.cwd,
    env: {},
    autostart: false,
    autoRestart: false,
    debug: { adapter: target.adapter, request: "launch" },
  };
}

export async function debugCurrentFile(): Promise<void> {
  const { tabs, activeTabId } = useEditorStore.getState();
  const tab = tabs.find((t) => t.id === activeTabId);
  if (!tab || tab.kind !== "file") {
    toast.error("No active file to debug");
    return;
  }

  const language = tab.language ?? detectLanguage(tab.name);
  const target = debugTargetForLanguage(language);
  if (!target) {
    toast.error(`No debug adapter for ${language ?? tab.name}`);
    return;
  }

  if (language === "java") {
    toast.info(
      "Java requires compiled classes — use a run config with debug adapter 'java' and a command like 'java -cp target/classes com.example.Main'",
    );
    return;
  }

  const workspaceRoot = useRunConfigStore.getState().workspaceRoot;
  if (!workspaceRoot) {
    toast.error("No workspace folder open");
    return;
  }

  if (usesProjectRuntime(language)) {
    const building = language === "rust" ? toast.loading("Building with cargo") : undefined;
    let config: RunConfig;
    try {
      config = await projectFileConfig(workspaceRoot, tab.path);
    } catch (error) {
      toast.error(`Cannot debug ${tab.name}`, { description: String(error) });
      return;
    } finally {
      if (building !== undefined) toast.dismiss(building);
    }
    await useDebugStore.getState().startSession(config);
    return;
  }

  await useDebugStore.getState().startSession({
    name: tab.name,
    command: `${target.runtime} "${tab.path}"`,
    env: {},
    autostart: false,
    autoRestart: false,
    debug: { adapter: target.adapter, request: "launch" },
  });
}
