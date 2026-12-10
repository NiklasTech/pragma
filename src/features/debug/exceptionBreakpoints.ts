import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";

import type { DapStatusEventPayload } from "./client";
import type { DapEventPayload } from "./debugState";

/** Stop at exceptions nothing catches, or at every exception thrown. */
export interface ExceptionMode {
  uncaught: boolean;
  all: boolean;
}

/** Which of the two choices the running debugger can carry out. */
export type ExceptionSupport = ExceptionMode;

/** The exception the program stopped on. */
export interface ExceptionDetails {
  type: string | null;
  message: string | null;
}

interface DapExceptionInfo {
  exceptionId: string;
  typeName: string | null;
  message: string | null;
}

const STORAGE_KEY = "pragma.debug.exceptions";
const DEFAULT_MODE: ExceptionMode = { uncaught: true, all: false };

export function loadExceptionMode(): ExceptionMode {
  if (typeof localStorage === "undefined") return DEFAULT_MODE;
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    if (typeof parsed !== "object" || parsed === null) return DEFAULT_MODE;
    const { uncaught, all } = parsed as Record<string, unknown>;
    return {
      uncaught: typeof uncaught === "boolean" ? uncaught : DEFAULT_MODE.uncaught,
      all: typeof all === "boolean" ? all : DEFAULT_MODE.all,
    };
  } catch {
    return DEFAULT_MODE;
  }
}

function saveExceptionMode(mode: ExceptionMode) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(mode));
  } catch {
    // ignore
  }
}

/** The details from a `stopped` event; `exceptionInfo` replaces them when the adapter has it. */
export function stoppedExceptionDetails(body: Record<string, unknown>): ExceptionDetails {
  const text = (value: unknown) =>
    typeof value === "string" && value.trim() ? value.trim() : null;
  const description = text(body.description);
  return {
    type: null,
    message: text(body.text) ?? (description === "Paused on exception" ? null : description),
  };
}

export function detailsFromInfo(info: DapExceptionInfo): ExceptionDetails {
  return {
    type: info.typeName ?? (info.exceptionId || null),
    message: info.message,
  };
}

interface ExceptionState {
  mode: ExceptionMode;
  /** Null while no session runs. */
  support: ExceptionSupport | null;
  /** The exception each paused session stopped on, by session id. */
  details: Record<string, ExceptionDetails>;
  setMode: (mode: ExceptionMode) => Promise<void>;
  handleDapEvent: (payload: DapEventPayload) => void;
  handleSessionStatus: (payload: DapStatusEventPayload) => void;
}

function without(details: Record<string, ExceptionDetails>, id: string) {
  const rest = { ...details };
  delete rest[id];
  return rest;
}

export const useDebugExceptions = create<ExceptionState>((set, get) => ({
  mode: loadExceptionMode(),
  support: null,
  details: {},

  setMode: async (mode) => {
    set({ mode });
    saveExceptionMode(mode);
    if (get().support === null) return;
    try {
      const support = await invoke<ExceptionSupport>("dap_set_exception_breakpoints", { mode });
      set({ support });
    } catch {
      // The session ended meanwhile; the next one starts with the mode.
    }
  },

  handleDapEvent: (payload) => {
    const sessionId = payload.sessionId;
    if (!sessionId) return;
    if (payload.event === "continued") {
      set({ details: without(get().details, sessionId) });
      return;
    }
    if (payload.event !== "stopped") return;
    const body = payload.body ?? {};
    if (body.reason !== "exception") {
      set({ details: without(get().details, sessionId) });
      return;
    }
    set({ details: { ...get().details, [sessionId]: stoppedExceptionDetails(body) } });
    const threadId = typeof body.threadId === "number" ? body.threadId : 1;
    void invoke<DapExceptionInfo>("dap_exception_info", { sessionId, threadId })
      .then((info) => set({ details: { ...get().details, [sessionId]: detailsFromInfo(info) } }))
      .catch(() => {});
  },

  handleSessionStatus: ({ sessionId, status }) => {
    if (status !== "running") set({ details: without(get().details, sessionId) });
    if (status === "starting") return;
    // What the running sessions together support; none running leaves nothing to choose.
    void invoke<ExceptionSupport>("dap_exception_support")
      .then((support) => set({ support }))
      .catch(() => set({ support: null }));
  },
}));
