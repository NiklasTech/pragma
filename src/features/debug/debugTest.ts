import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";

import { useEditorStore } from "@/shared/stores/editor";
import { useRunConfigStore, type RunConfig } from "@/shared/stores/runConfig";
import { useDebugStore } from "./store";
import { findTests, testAtLine, type TestCase } from "./testCases";

interface DapTestTarget {
  adapter: string;
  command: string;
  cwd: string;
}

/** The debug configuration that runs only `test`, with the test runner the project uses. */
export async function testDebugConfig(
  workspaceRoot: string,
  file: string,
  test: TestCase,
): Promise<RunConfig> {
  const target = await invoke<DapTestTarget>("dap_test_config", {
    req: { workspaceRoot, file, name: test.name, kind: test.kind, scope: test.scope },
  });
  return {
    name: test.name,
    command: target.command,
    cwd: target.cwd,
    env: {},
    autostart: false,
    autoRestart: false,
    debug: { adapter: target.adapter, request: "launch" },
  };
}

/** Runs one test under the debugger. */
export async function debugTest(file: string, test: TestCase): Promise<void> {
  const workspaceRoot = useRunConfigStore.getState().workspaceRoot;
  if (!workspaceRoot) {
    toast.error("No workspace folder open");
    return;
  }
  let config: RunConfig;
  try {
    config = await testDebugConfig(workspaceRoot, file, test);
  } catch (error) {
    toast.error(`Cannot debug ${test.name}`, { description: String(error) });
    return;
  }
  await useDebugStore.getState().startSession(config);
}

/** Debugs the test the cursor is in, in the active editor tab. */
export async function debugTestAtCursor(): Promise<void> {
  const { tabs, activeTabId, cursorPositions } = useEditorStore.getState();
  const tab = tabs.find((t) => t.id === activeTabId);
  if (!tab || tab.kind !== "file") {
    toast.error("No active file to debug");
    return;
  }
  const line = cursorPositions[tab.id]?.line ?? 1;
  const test = testAtLine(findTests(tab.path, tab.content), line);
  if (!test) {
    toast.error("The cursor is in no test");
    return;
  }
  await debugTest(tab.path, test);
}
