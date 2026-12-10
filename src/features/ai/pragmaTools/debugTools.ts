import { readNumberInput, readStringInput, resolveWorkspacePath } from "@/features/agent/toolInput";
import { dapEvaluate, type DebugVariable } from "@/features/debug/client";
import {
  debugTargetForLanguage,
  projectFileConfig,
  usesProjectRuntime,
} from "@/features/debug/debugCurrentFile";
import { testDebugConfig } from "@/features/debug/debugTest";
import { findTests, testKind } from "@/features/debug/testCases";
import { useDebugExceptions } from "@/features/debug/exceptionBreakpoints";
import { useDebugStore } from "@/features/debug/store";
import { findSession } from "@/features/debug/debugSessions";
import { invoke } from "@tauri-apps/api/core";
import { detectLanguage } from "@/shared/lib/language";
import { useRunConfigStore } from "@/shared/stores/runConfig";

import { allowed, projectConfigs } from "./processTools";
import type { PragmaToolContext, PragmaToolHandler } from "./types";

const MAX_FRAMES = 20;
const MAX_VARIABLES = 50;
const MAX_VALUE = 200;
const CONSOLE_LINES = 20;
const PAUSE_WAIT_MS = 10_000;

type DebugSnapshot = ReturnType<typeof useDebugStore.getState>;

function relative(path: string, root: string): string {
  const base = root.replace(/[\\/]+$/, "");
  return path.startsWith(`${base}/`) ? path.slice(base.length + 1) : path;
}

function clip(value: string): string {
  const flat = value.replace(/\s+/g, " ");
  return flat.length > MAX_VALUE ? `${flat.slice(0, MAX_VALUE)}…` : flat;
}

export function formatVariables(variables: readonly DebugVariable[]): string[] {
  const rows = variables.slice(0, MAX_VARIABLES).map((v) => {
    const type = v.type ? `: ${v.type}` : "";
    const ref = v.variablesReference > 0 ? ` [ref ${v.variablesReference}]` : "";
    return `- ${v.name}${type} = ${clip(v.value)}${ref}`;
  });
  if (variables.length > MAX_VARIABLES) rows.push(`- … ${variables.length - MAX_VARIABLES} more`);
  return rows;
}

/** The debug session as text: state, where it paused, stack, locals, breakpoints and console. */
export function describeDebugState(state: DebugSnapshot, root: string): string {
  const parts: string[] = [];
  const sessions = Object.values(state.sessions);
  if (sessions.length > 1) {
    const list = sessions.map((session) => {
      const shown = session.id === state.activeSessionId ? " (shown below)" : "";
      const what =
        session.status === "running" ? (session.isStopped ? "paused" : "running") : session.status;
      return `- ${session.sessionName}: ${what}${shown}`;
    });
    parts.push(`Debug sessions (pick one with session):\n${list.join("\n")}`);
  }
  if (state.status === "inactive") {
    parts.push("No debug session runs. Start one with debug_start.");
  } else if (state.status === "error") {
    parts.push(
      `The debug session failed: ${(state.statusError ?? "unknown error").replace(/\.+$/, "")}.`,
    );
  } else if (state.status === "starting") {
    parts.push(`${state.sessionName ?? "The session"} is starting.`);
  } else if (!state.isStopped) {
    parts.push(`${state.sessionName ?? "The program"} runs; it is not paused.`);
  } else {
    const top = state.frames[0];
    const where = top?.source?.path ? ` at ${relative(top.source.path, root)}:${top.line}` : "";
    parts.push(
      `${state.sessionName ?? "The program"} is paused (${state.stopReason ?? "paused"})${where}.`,
    );
    const exception = state.activeSessionId
      ? useDebugExceptions.getState().details[state.activeSessionId]
      : undefined;
    if (state.stopReason === "exception" && exception) {
      parts.push(
        `Exception: ${[exception.type, exception.message].filter(Boolean).join(": ") || "unknown"}`,
      );
    }
    // Frames without a file (runtime internals) say nothing to an agent; they are counted only.
    const own = state.frames.filter(
      (frame) => frame.source?.path && !frame.source.path.startsWith("<"),
    );
    const hidden = state.frames.length - own.length;
    if (own.length > 0) {
      const frames = own.slice(0, MAX_FRAMES).map((frame) => {
        const marker = frame.id === state.selectedFrameId ? "> " : "  ";
        const source = `${relative(frame.source?.path ?? "", root)}:${frame.line}`;
        return `${marker}${frame.name} (${source})`;
      });
      if (hidden > 0) frames.push(`  … ${hidden} runtime frames`);
      parts.push(`Call stack:\n${frames.join("\n")}`);
    }
    const scopes = state.selectedFrameId !== null ? state.scopes[state.selectedFrameId] : undefined;
    for (const scope of scopes ?? []) {
      const variables = state.variables[scope.variablesReference];
      if (!variables) continue;
      parts.push(`${scope.name}:\n${formatVariables(variables).join("\n") || "- (none)"}`);
    }
  }

  const breakpoints = Object.entries(state.breakpoints).flatMap(([file, lines]) =>
    lines.map((line) => {
      const condition = state.breakpointSettings[file]?.[line]?.condition;
      return `- ${relative(file, root)}:${line}${condition ? ` if ${condition}` : ""}`;
    }),
  );
  parts.push(
    breakpoints.length > 0 ? `Breakpoints:\n${breakpoints.join("\n")}` : "No breakpoints.",
  );
  const mode = useDebugExceptions.getState().mode;
  parts.push(`Stops on ${mode.all ? "all" : mode.uncaught ? "uncaught" : "no"} exceptions.`);

  const output = state.consoleEntries
    .map((entry) => entry.text.trimEnd())
    .filter(Boolean)
    .slice(-CONSOLE_LINES);
  if (output.length > 0) parts.push(`Debug console:\n${output.join("\n")}`);
  return parts.join("\n\n");
}

/** Loads the variables of the selected frame's cheap scopes, so the state can show them. */
async function loadLocals(): Promise<void> {
  const store = useDebugStore.getState();
  const frameId = store.selectedFrameId;
  if (!store.isStopped || frameId === null) return;
  // The stack arrives before its scopes; selecting the frame loads them.
  if (!store.scopes[frameId]) await store.selectFrame(frameId);
  const current = useDebugStore.getState();
  for (const scope of current.scopes[frameId] ?? []) {
    if (!scope.expensive) await current.loadVariables(scope.variablesReference);
  }
}

/**
 * Waits until the program paused with a stack other than `before`, the session ended, or the time
 * ran out. A stop event can arrive before its stack, so the old frames do not count.
 */
function settle(timeoutMs: number, before: DebugSnapshot["frames"]): Promise<void> {
  const done = (state: DebugSnapshot) =>
    state.status === "inactive" ||
    state.status === "error" ||
    (state.status === "running" &&
      state.isStopped &&
      state.frames !== before &&
      state.frames.length > 0);
  return new Promise((resolve) => {
    if (done(useDebugStore.getState())) {
      resolve();
      return;
    }
    const timer = setTimeout(finish, timeoutMs);
    const unsubscribe = useDebugStore.subscribe((state) => {
      if (done(state)) finish();
    });
    function finish() {
      clearTimeout(timer);
      unsubscribe();
      resolve();
    }
  });
}

async function currentState(context: PragmaToolContext): Promise<string> {
  await loadLocals();
  return describeDebugState(useDebugStore.getState(), context.cwd);
}

/**
 * Selects the session `args.session` names; null when it names none of them, so the caller can
 * answer with the list.
 */
function pickSession(args: unknown): string | null {
  const name = readStringInput(args, "session").trim();
  if (!name) return "";
  const { sessions, activeSessionId, selectSession } = useDebugStore.getState();
  const session = findSession(sessions, name, activeSessionId);
  if (!session) {
    const names = Object.values(sessions).map((item) => item.sessionName);
    return `There is no debug session named "${name}".${names.length ? ` Running: ${names.join(", ")}.` : ""}`;
  }
  if (session.id !== activeSessionId) selectSession(session.id);
  return "";
}

async function state(args: unknown, context: PragmaToolContext): Promise<string> {
  const missing = pickSession(args);
  if (missing) return missing;
  return currentState(context);
}

async function variables(args: unknown): Promise<string> {
  const missing = pickSession(args);
  if (missing) return missing;
  const ref = Math.trunc(readNumberInput(args, "ref") ?? 0);
  if (ref < 1) throw new Error("ref is required");
  if (!useDebugStore.getState().isStopped) return "The program is not paused, so no variables.";
  await useDebugStore.getState().loadVariables(ref);
  const loaded = useDebugStore.getState().variables[ref];
  if (!loaded) return `No variables under ref ${ref}; refs change after every step.`;
  return formatVariables(loaded).join("\n") || "(empty)";
}

const EXCEPTION_MODES = {
  none: { uncaught: false, all: false },
  uncaught: { uncaught: true, all: false },
  all: { uncaught: true, all: true },
} as const;

async function setExceptions(choice: string): Promise<string> {
  if (!(choice in EXCEPTION_MODES)) throw new Error("exceptions must be none, uncaught or all");
  const exceptions = useDebugExceptions.getState();
  await exceptions.setMode(EXCEPTION_MODES[choice as keyof typeof EXCEPTION_MODES]);
  const support = useDebugExceptions.getState().support;
  const missing =
    support && ((choice === "all" && !support.all) || (choice === "uncaught" && !support.uncaught));
  const done = choice === "none" ? "Stops on no exceptions." : `Stops on ${choice} exceptions.`;
  return missing ? `${done} This session's debugger cannot do that, though.` : done;
}

async function breakpoint(args: unknown, context: PragmaToolContext): Promise<string> {
  const exceptions = readStringInput(args, "exceptions").trim();
  if (!exceptions) return lineBreakpoint(args, context);
  const note = await setExceptions(exceptions);
  if (!readStringInput(args, "file").trim()) return note;
  return `${note}\n${await lineBreakpoint(args, context)}`;
}

async function lineBreakpoint(args: unknown, context: PragmaToolContext): Promise<string> {
  const path = readStringInput(args, "file").trim();
  const line = Math.trunc(readNumberInput(args, "line") ?? 0);
  if (!path) throw new Error("file is required");
  if (line < 1) throw new Error("line must be 1 or more");
  const file = resolveWorkspacePath(context.cwd, path);
  const condition = readStringInput(args, "condition").trim();
  const store = useDebugStore.getState();
  const present = store.breakpoints[file]?.includes(line) ?? false;
  const shown = `${relative(file, context.cwd)}:${line}`;

  if (readStringInput(args, "action") === "remove") {
    if (!present) return `There is no breakpoint at ${shown}.`;
    store.toggleBreakpoint(file, line);
    return `Removed the breakpoint at ${shown}.`;
  }
  if (condition) {
    store.setBreakpointSettings(file, line, {
      ...store.breakpointSettings[file]?.[line],
      condition,
    });
    return `Set a breakpoint at ${shown} that stops when ${condition}.`;
  }
  if (!present) store.toggleBreakpoint(file, line);
  return `Set a breakpoint at ${shown}.`;
}

async function start(args: unknown, context: PragmaToolContext): Promise<string> {
  const name = readStringInput(args, "name").trim();
  const path = readStringInput(args, "file").trim();
  const testName = readStringInput(args, "test").trim();
  if (!name && !path) throw new Error("name or file is required");
  if (testName && !path) throw new Error("test needs the file it is in");
  if (useRunConfigStore.getState().workspaceRoot !== context.rootPath) {
    return "Debugging works in the folder that is open in Pragma's window only.";
  }

  let config;
  if (name) {
    const configs = await projectConfigs(context.rootPath);
    config = configs.find((item) => item.name === name);
    if (!config) throw new Error(`No process named "${name}".`);
    if (!config.debug) return `${name} has no debug configuration, so it cannot be debugged.`;
  } else if (testName) {
    const file = resolveWorkspacePath(context.cwd, path);
    if (!testKind(file)) {
      return "That is no test file Pragma knows: Vitest or Jest, pytest, Go or Rust tests.";
    }
    const { content } = await invoke<{ content: string }>("read_text_file", { path: file });
    const tests = findTests(file, content);
    const test = tests.find((item) => item.name === testName);
    if (!test) {
      const names = tests.map((item) => item.name).slice(0, 20);
      return `There is no test "${testName}" in ${path}.${names.length ? ` Its tests: ${names.join(", ")}.` : ""}`;
    }
    config = await testDebugConfig(context.rootPath, file, test);
  } else {
    const file = resolveWorkspacePath(context.cwd, path);
    const language = detectLanguage(file);
    const target = debugTargetForLanguage(language);
    if (usesProjectRuntime(language)) {
      try {
        config = await projectFileConfig(context.rootPath, file);
      } catch (error) {
        return `Cannot debug ${path}: ${String(error)}`;
      }
    } else if (!target || !target.runtime) {
      return "Only Python, JavaScript, TypeScript, Go and Rust files can be debugged directly; use a process with a debug configuration for others.";
    } else {
      config = {
        name: file.split(/[\\/]/).pop() ?? file,
        command: `${target.runtime} "${file}"`,
        env: {},
        autostart: false,
        autoRestart: false,
        debug: { adapter: target.adapter, request: "launch" as const },
      };
    }
  }
  if (!(await allowed(context, "debug_start", args, config.command))) {
    return "The user did not allow starting it. Nothing was started.";
  }
  const before = useDebugStore.getState().frames;
  await useDebugStore.getState().startSession(config);
  await settle(PAUSE_WAIT_MS, before);
  return currentState(context);
}

const STEPS = {
  continue: "continueSession",
  pause: "pauseSession",
  step_over: "stepOver",
  step_in: "stepInto",
  step_out: "stepOut",
} as const;

async function control(args: unknown, context: PragmaToolContext): Promise<string> {
  const action = readStringInput(args, "action");
  const missing = pickSession(args);
  if (missing) return missing;
  const store = useDebugStore.getState();
  if (store.status !== "running") return describeDebugState(store, context.cwd);

  if (action === "stop") {
    if (
      !(await allowed(context, "debug_control", args, `Stop ${store.sessionName ?? "debugging"}`))
    ) {
      return "The user did not allow stopping it. The session goes on.";
    }
    await store.stopSession();
    return "Stopped the debug session.";
  }
  if (!(action in STEPS)) {
    throw new Error("action must be continue, pause, step_over, step_in, step_out or stop");
  }
  const paused = store.isStopped;
  if (action === "pause" ? paused : !paused) {
    return `The program is ${paused ? "already paused" : "not paused"}.\n\n${await currentState(context)}`;
  }
  const before = store.frames;
  await store[STEPS[action as keyof typeof STEPS]]();
  await settle(PAUSE_WAIT_MS, before);
  return currentState(context);
}

async function evaluate(args: unknown, context: PragmaToolContext): Promise<string> {
  const expression = readStringInput(args, "expression").trim();
  if (!expression) throw new Error("expression is required");
  const missing = pickSession(args);
  if (missing) return missing;
  const store = useDebugStore.getState();
  if (!store.activeSessionId || store.status !== "running" || !store.isStopped) {
    return "The program is not paused, so there is nothing to evaluate in.";
  }
  if (!(await allowed(context, "debug_evaluate", args, expression))) {
    return "The user did not allow evaluating it.";
  }
  const result = await dapEvaluate(
    store.activeSessionId,
    expression,
    store.selectedFrameId ?? undefined,
    "repl",
  );
  const type = result.type ? ` (${result.type})` : "";
  const ref = result.variablesReference > 0 ? ` [ref ${result.variablesReference}]` : "";
  return `${clip(result.result)}${type}${ref}`;
}

export const DEBUG_TOOLS: Record<string, PragmaToolHandler> = {
  debug_state: state,
  debug_variables: variables,
  debug_breakpoint: breakpoint,
  debug_start: start,
  debug_control: control,
  debug_evaluate: evaluate,
};
