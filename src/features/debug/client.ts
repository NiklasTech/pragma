import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { isWorkspaceWindow } from "@/shared/lib/windowScope";
import { useDebugStore } from "./store";
import { loadExceptionMode, useDebugExceptions } from "./exceptionBreakpoints";
import type { DapEventPayload } from "./debugState";
import type { SourceBreakpoint } from "./breakpointSettings";

export interface DapAdapterInfo {
  id: string;
  label: string;
  available: boolean;
  install_hint?: string | null;
}

export interface DapInstallResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface DapEnsureResult {
  adapterId: string;
  installed: boolean;
  available: boolean;
}

export type DapInstallStage = "downloading" | "extracting" | "installing" | "done" | "error";

export interface DapInstallProgressEvent {
  adapterId: string;
  stage: DapInstallStage;
  percent?: number | null;
  message: string;
}

export interface DapStatusEventPayload {
  /** The debug session the status is of; several can run at once. */
  sessionId: string;
  status: "starting" | "running" | "stopped" | "error";
  adapter?: string | null;
  /** Sent with `starting`. */
  name?: string | null;
  error?: string | null;
}

export interface DebugStackFrame {
  id: number;
  name: string;
  line: number;
  column: number;
  source?: { name?: string; path?: string };
}

export interface DebugScope {
  name: string;
  variablesReference: number;
  expensive: boolean;
}

export interface DebugVariable {
  name: string;
  value: string;
  type?: string;
  variablesReference: number;
}

export interface DebugEvaluateResult {
  result: string;
  type?: string;
  variablesReference: number;
}

export interface DebugBreakpointResult {
  verified: boolean;
  line?: number;
  message?: string;
}

export type DapStartParams = {
  workspaceRoot: string;
  adapter: string;
  command: string;
  cwd?: string;
  env?: Record<string, string>;
  /** Env files relative to `cwd`, loaded before `env`. */
  envFiles?: string[];
  request?: "launch" | "attach";
  name?: string;
  breakpoints?: Array<{ path: string; breakpoints: SourceBreakpoint[] }>;
  args?: string[];
  host?: string;
  port?: number;
  processId?: number;
};

export interface DapProcessInfo {
  pid: number;
  name: string;
  command: string;
}

export function dapListAdapters(): Promise<DapAdapterInfo[]> {
  return invoke("dap_list_adapters");
}

export function dapInstallAdapter(adapterId: string): Promise<DapInstallResult> {
  return invoke("dap_install_adapter", { adapterId });
}

export function dapEnsureAdapter(language: string): Promise<DapEnsureResult> {
  return invoke("dap_ensure_adapter", { language });
}

export function listenDapInstallProgress(
  handler: (event: DapInstallProgressEvent) => void,
): Promise<() => void> {
  return listen<DapInstallProgressEvent>("dap_install_progress", (event) => handler(event.payload));
}

/** Starts a debug session next to the running ones; resolves with its id. */
export function dapStart(params: DapStartParams): Promise<string> {
  return invoke("dap_start", { params: { exceptions: loadExceptionMode(), ...params } });
}

export function dapListProcesses(): Promise<DapProcessInfo[]> {
  return invoke("dap_list_processes");
}

export function dapStop(sessionId: string): Promise<void> {
  return invoke("dap_stop", { sessionId });
}

export function dapSetBreakpoints(
  filePath: string,
  breakpoints: SourceBreakpoint[],
): Promise<DebugBreakpointResult[]> {
  return invoke("dap_set_breakpoints", { filePath, breakpoints });
}

export function dapContinue(sessionId: string, threadId: number): Promise<void> {
  return invoke("dap_continue", { sessionId, threadId });
}

export function dapPause(sessionId: string, threadId: number): Promise<void> {
  return invoke("dap_pause", { sessionId, threadId });
}

export function dapNext(sessionId: string, threadId: number): Promise<void> {
  return invoke("dap_next", { sessionId, threadId });
}

export function dapStepIn(sessionId: string, threadId: number): Promise<void> {
  return invoke("dap_step_in", { sessionId, threadId });
}

export function dapStepOut(sessionId: string, threadId: number): Promise<void> {
  return invoke("dap_step_out", { sessionId, threadId });
}

export function dapStackTrace(sessionId: string, threadId: number): Promise<DebugStackFrame[]> {
  return invoke("dap_stack_trace", { sessionId, threadId });
}

export function dapScopes(sessionId: string, frameId: number): Promise<DebugScope[]> {
  return invoke("dap_scopes", { sessionId, frameId });
}

export function dapVariables(
  sessionId: string,
  variablesReference: number,
): Promise<DebugVariable[]> {
  return invoke("dap_variables", { sessionId, variablesReference });
}

export type DapEvaluateContext = "watch" | "repl" | "hover" | "clipboard";

export function dapEvaluate(
  sessionId: string,
  expression: string,
  frameId?: number,
  context?: DapEvaluateContext,
): Promise<DebugEvaluateResult> {
  return invoke("dap_evaluate", { sessionId, expression, frameId, context });
}

let listenersInitialized = false;

export function initDebugListeners() {
  if (listenersInitialized) return;
  listenersInitialized = true;

  // Debug events are broadcast to all windows from the backend; the workspace
  // window applies them to the store and floating windows receive the
  // resulting state via cross-window store sync.
  if (!isWorkspaceWindow()) return;

  void listen<DapEventPayload>("dap_event", (event) => {
    useDebugStore.getState().handleDapEvent(event.payload);
    useDebugExceptions.getState().handleDapEvent(event.payload);
  });

  void listen<DapStatusEventPayload>("dap_status_changed", (event) => {
    useDebugStore.getState().handleStatusEvent(event.payload);
    useDebugExceptions.getState().handleSessionStatus(event.payload);
  });
}
