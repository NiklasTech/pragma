import { create } from "zustand";
import { toast } from "sonner";
import { crossWindowSync } from "@/shared/stores/sync/crossWindowSync";
import { getWindowScope } from "@/shared/lib/windowScope";
import { envFilesOf, useRunConfigStore, type RunConfig } from "@/shared/stores/runConfig";
import { useLayoutStore } from "@/shell/layout/store";
import {
  dapContinue,
  dapEvaluate,
  dapNext,
  dapPause,
  dapScopes,
  dapSetBreakpoints,
  dapStackTrace,
  dapStart,
  dapStepIn,
  dapStepOut,
  dapStop,
  dapVariables,
  type DapStatusEventPayload,
  type DebugScope,
  type DebugStackFrame,
  type DebugVariable,
} from "./client";
import { ensureAdapterForLanguage } from "./ensureAdapter";
import {
  loadPersistedBreakpoints,
  mapDapEvent,
  persistBreakpoints,
  sameLines,
  toFileBreakpoints,
  toggleBreakpointLine,
  type DapEventPayload,
} from "./debugState";
import {
  loadPersistedBreakpointSettings,
  normalizeBreakpointSettings,
  persistBreakpointSettings,
  remapFileSettings,
  setLineSettings,
  toSourceBreakpoints,
  type BreakpointSettings,
  type BreakpointSettingsMap,
} from "./breakpointSettings";
import {
  appendConsoleEntry,
  outputEntryKind,
  pushConsoleHistory,
  type ConsoleEntry,
} from "./debugConsole";
import {
  newSession,
  nextSessionId,
  pausedStateCleared,
  sessionFields,
  type DebugSessionView,
} from "./debugSessions";

export type DebugSessionStatus = "inactive" | "starting" | "running" | "error";

export interface WatchEntry {
  id: string;
  expression: string;
  value?: string;
  error?: string;
}

interface DebugState {
  breakpoints: Record<string, number[]>;
  breakpointSettings: BreakpointSettingsMap;
  status: DebugSessionStatus;
  statusError: string | null;
  sessionName: string | null;
  isStopped: boolean;
  stopReason: string | null;
  stoppedThreadId: number | null;
  frames: DebugStackFrame[];
  selectedFrameId: number | null;
  scopes: Record<number, DebugScope[]>;
  variables: Record<number, DebugVariable[]>;
  watches: WatchEntry[];
  consoleEntries: ConsoleEntry[];
  consoleHistory: string[];
  /** Every running debug session; the fields above show the selected one. */
  sessions: Record<string, DebugSessionView>;
  activeSessionId: string | null;
}

interface DebugActions {
  toggleBreakpoint: (file: string, line: number) => void;
  syncFileBreakpoints: (file: string, lines: number[]) => void;
  setBreakpointSettings: (file: string, line: number, settings: BreakpointSettings) => void;
  startSession: (config: RunConfig) => Promise<void>;
  /** Stops a session, the selected one by default. */
  stopSession: (sessionId?: string) => Promise<void>;
  selectSession: (sessionId: string) => void;
  continueSession: () => Promise<void>;
  pauseSession: () => Promise<void>;
  stepOver: () => Promise<void>;
  stepInto: () => Promise<void>;
  stepOut: () => Promise<void>;
  selectFrame: (frameId: number) => Promise<void>;
  loadVariables: (variablesReference: number) => Promise<void>;
  addWatch: (expression: string) => void;
  removeWatch: (id: string) => void;
  evaluateInConsole: (expression: string) => Promise<void>;
  clearConsole: () => void;
  handleDapEvent: (payload: DapEventPayload) => void;
  handleStatusEvent: (payload: DapStatusEventPayload) => void;
}

const initialState: DebugState = {
  breakpoints: loadPersistedBreakpoints(),
  breakpointSettings: loadPersistedBreakpointSettings(),
  status: "inactive",
  statusError: null,
  sessionName: null,
  isStopped: false,
  stopReason: null,
  stoppedThreadId: null,
  frames: [],
  selectedFrameId: null,
  scopes: {},
  variables: {},
  watches: [],
  consoleEntries: [],
  consoleHistory: [],
  sessions: {},
  activeSessionId: null,
};

export const useDebugStore = create<DebugState & DebugActions>(
  crossWindowSync<DebugState & DebugActions>(
    "debug",
    getWindowScope(),
  )((set, get) => {
    const currentThreadId = () => get().stoppedThreadId ?? 1;

    /** Changes a session, and the fields shown when it is the selected one. */
    const patch = (id: string, partial: Partial<DebugSessionView>) => {
      const { sessions, activeSessionId } = get();
      const current = sessions[id];
      if (!current) return;
      set({
        sessions: { ...sessions, [id]: { ...current, ...partial } },
        ...(id === activeSessionId ? partial : {}),
      });
    };

    /** Changes the selected session, or the idle fields when none runs. */
    const patchActive = (partial: Partial<DebugSessionView>) => {
      const id = get().activeSessionId;
      if (id) patch(id, partial);
      else set(partial);
    };

    const sendFileBreakpoints = (file: string) => {
      if (!Object.values(get().sessions).some((session) => session.status === "running")) return;
      const { breakpoints, breakpointSettings } = get();
      void dapSetBreakpoints(
        file,
        toSourceBreakpoints(breakpoints[file] ?? [], breakpointSettings[file]),
      ).catch(() => {});
    };

    const updateBreakpointSettings = (breakpointSettings: BreakpointSettingsMap) => {
      set({ breakpointSettings });
      persistBreakpointSettings(breakpointSettings);
    };

    const evaluateWatches = async () => {
      const { watches, selectedFrameId, status, activeSessionId } = get();
      if (!activeSessionId || status !== "running" || watches.length === 0) return;

      await Promise.all(
        watches.map(async (watch) => {
          try {
            const result = await dapEvaluate(
              activeSessionId,
              watch.expression,
              selectedFrameId ?? undefined,
            );
            set({
              watches: get().watches.map((w) =>
                w.id === watch.id ? { ...w, value: result.result, error: undefined } : w,
              ),
            });
          } catch (err) {
            set({
              watches: get().watches.map((w) =>
                w.id === watch.id ? { ...w, value: undefined, error: String(err) } : w,
              ),
            });
          }
        }),
      );
    };

    const loadFrameScopes = async (id: string, frameId: number) => {
      try {
        const scopes = await dapScopes(id, frameId);
        const session = get().sessions[id];
        if (session) patch(id, { scopes: { ...session.scopes, [frameId]: scopes } });
      } catch {
        // ignore
      }
    };

    const loadStackTrace = async (id: string, threadId: number) => {
      try {
        const frames = await dapStackTrace(id, threadId);
        if (!get().sessions[id]?.isStopped) return;
        const selectedFrameId = frames[0]?.id ?? null;
        patch(id, { frames, selectedFrameId, scopes: {}, variables: {} });
        if (selectedFrameId !== null) {
          await loadFrameScopes(id, selectedFrameId);
        }
        if (id === get().activeSessionId) await evaluateWatches();
      } catch {
        // ignore
      }
    };

    /** Shows a start that failed: in the Debug view when nothing else runs, else as a toast. */
    const startFailed = (error: string) => {
      if (get().activeSessionId) toast.error("Debugging did not start", { description: error });
      else set({ status: "error", statusError: error });
    };

    return {
      ...initialState,

      toggleBreakpoint: (file, line) => {
        const breakpoints = toggleBreakpointLine(get().breakpoints, file, line);
        set({ breakpoints });
        persistBreakpoints(breakpoints);
        if (!breakpoints[file]?.includes(line) && get().breakpointSettings[file]?.[line]) {
          updateBreakpointSettings(setLineSettings(get().breakpointSettings, file, line, null));
        }
        sendFileBreakpoints(file);
      },

      syncFileBreakpoints: (file, lines) => {
        const current = get().breakpoints[file] ?? [];
        if (sameLines(current, lines)) return;
        const breakpoints = { ...get().breakpoints };
        if (lines.length === 0) {
          delete breakpoints[file];
        } else {
          breakpoints[file] = lines;
        }
        set({ breakpoints });
        persistBreakpoints(breakpoints);

        const fileSettings = get().breakpointSettings[file];
        if (fileSettings) {
          const remapped = remapFileSettings(fileSettings, current, lines);
          const breakpointSettings = { ...get().breakpointSettings };
          if (Object.keys(remapped).length === 0) {
            delete breakpointSettings[file];
          } else {
            breakpointSettings[file] = remapped;
          }
          updateBreakpointSettings(breakpointSettings);
        }
      },

      setBreakpointSettings: (file, line, settings) => {
        const current = get().breakpoints[file] ?? [];
        if (!current.includes(line)) {
          const breakpoints = toggleBreakpointLine(get().breakpoints, file, line);
          set({ breakpoints });
          persistBreakpoints(breakpoints);
        }
        updateBreakpointSettings(
          setLineSettings(
            get().breakpointSettings,
            file,
            line,
            normalizeBreakpointSettings(settings),
          ),
        );
        sendFileBreakpoints(file);
      },

      startSession: async (config) => {
        if (!config.debug) return;
        const workspaceRoot = useRunConfigStore.getState().workspaceRoot;
        if (!workspaceRoot) return;

        const layout = useLayoutStore.getState();
        layout.setSidebarCollapsed(false);
        layout.setSidebarTab("debug");

        if (!get().activeSessionId) {
          set({ ...sessionFields(undefined), status: "starting", sessionName: config.name });
        }

        const adapter = await ensureAdapterForLanguage(config.debug.adapter);
        if (!adapter) {
          startFailed("Debug adapter is not available");
          return;
        }

        try {
          await dapStart({
            workspaceRoot,
            adapter: config.debug.adapter,
            command: config.command,
            cwd: config.cwd,
            env: config.env,
            envFiles: envFilesOf(config),
            request: config.debug.request ?? "launch",
            name: config.name,
            breakpoints: toFileBreakpoints(get().breakpoints, get().breakpointSettings),
            args: config.debug.args,
            host: config.debug.host,
            port: config.debug.port,
            processId: config.debug.processId,
          });
        } catch (err) {
          // A session that got as far as starting shows its error itself.
          const shown = Object.values(get().sessions).some(
            (session) => session.status === "error" && session.statusError === String(err),
          );
          if (!shown) startFailed(String(err));
        }
      },

      stopSession: async (sessionId) => {
        const id = sessionId ?? get().activeSessionId;
        if (!id) {
          if (get().status === "error") set(sessionFields(undefined));
          return;
        }
        try {
          await dapStop(id);
        } catch {
          // The session already ended in the backend, or it never started: forget it here.
          get().handleStatusEvent({ sessionId: id, status: "stopped" });
        }
      },

      selectSession: (sessionId) => {
        const session = get().sessions[sessionId];
        if (!session) return;
        set({ activeSessionId: sessionId, ...sessionFields(session) });
        void evaluateWatches();
      },

      continueSession: async () => {
        const id = get().activeSessionId;
        if (!id || get().status !== "running" || !get().isStopped) return;
        patch(id, { isStopped: false });
        try {
          await dapContinue(id, currentThreadId());
        } catch {
          // ignore
        }
      },

      pauseSession: async () => {
        const id = get().activeSessionId;
        if (!id || get().status !== "running" || get().isStopped) return;
        try {
          await dapPause(id, currentThreadId());
        } catch {
          // ignore
        }
      },

      stepOver: async () => {
        const id = get().activeSessionId;
        if (!id || !get().isStopped) return;
        patch(id, { isStopped: false });
        try {
          await dapNext(id, currentThreadId());
        } catch {
          // ignore
        }
      },

      stepInto: async () => {
        const id = get().activeSessionId;
        if (!id || !get().isStopped) return;
        patch(id, { isStopped: false });
        try {
          await dapStepIn(id, currentThreadId());
        } catch {
          // ignore
        }
      },

      stepOut: async () => {
        const id = get().activeSessionId;
        if (!id || !get().isStopped) return;
        patch(id, { isStopped: false });
        try {
          await dapStepOut(id, currentThreadId());
        } catch {
          // ignore
        }
      },

      selectFrame: async (frameId) => {
        const id = get().activeSessionId;
        if (!id) return;
        patch(id, { selectedFrameId: frameId });
        if (!get().scopes[frameId]) {
          await loadFrameScopes(id, frameId);
        }
        await evaluateWatches();
      },

      loadVariables: async (variablesReference) => {
        const id = get().activeSessionId;
        if (!id || get().variables[variablesReference]) return;
        try {
          const variables = await dapVariables(id, variablesReference);
          const session = get().sessions[id];
          if (session) {
            patch(id, { variables: { ...session.variables, [variablesReference]: variables } });
          }
        } catch {
          // ignore
        }
      },

      addWatch: (expression) => {
        const trimmed = expression.trim();
        if (!trimmed) return;
        set({
          watches: [...get().watches, { id: crypto.randomUUID(), expression: trimmed }],
        });
        void evaluateWatches();
      },

      removeWatch: (id) => {
        set({ watches: get().watches.filter((w) => w.id !== id) });
      },

      evaluateInConsole: async (expression) => {
        const trimmed = expression.trim();
        if (!trimmed) return;
        set({ consoleHistory: pushConsoleHistory(get().consoleHistory, trimmed) });
        patchActive({ consoleEntries: appendConsoleEntry(get().consoleEntries, "input", trimmed) });
        const id = get().activeSessionId;
        if (!id || get().status !== "running") {
          patchActive({
            consoleEntries: appendConsoleEntry(
              get().consoleEntries,
              "error",
              "No active debug session",
            ),
          });
          return;
        }
        try {
          const result = await dapEvaluate(id, trimmed, get().selectedFrameId ?? undefined, "repl");
          const entries = get().sessions[id]?.consoleEntries ?? [];
          patch(id, { consoleEntries: appendConsoleEntry(entries, "result", result.result) });
        } catch (err) {
          const entries = get().sessions[id]?.consoleEntries ?? [];
          patch(id, { consoleEntries: appendConsoleEntry(entries, "error", String(err)) });
        }
      },

      clearConsole: () => {
        patchActive({ consoleEntries: [] });
      },

      handleDapEvent: (payload) => {
        const id = payload.sessionId;
        const session = id ? get().sessions[id] : undefined;
        if (!id || !session) return;
        const effect = mapDapEvent(payload);

        if (effect.appendOutput) {
          patch(id, {
            consoleEntries: appendConsoleEntry(
              session.consoleEntries,
              outputEntryKind(effect.outputCategory),
              effect.appendOutput,
            ),
          });
        }

        if (effect.sessionEnded) {
          patch(id, pausedStateCleared);
          return;
        }

        if (effect.isStopped) {
          const threadId = effect.stoppedThreadId ?? 1;
          patch(id, {
            isStopped: true,
            stopReason: effect.stopReason ?? null,
            stoppedThreadId: threadId,
          });
          void loadStackTrace(id, threadId);
        } else if (effect.isStopped === false) {
          patch(id, pausedStateCleared);
        }
      },

      handleStatusEvent: (payload) => {
        const id = payload.sessionId;
        switch (payload.status) {
          case "starting": {
            const session = newSession(id, payload.name ?? "Debug", payload.adapter ?? null);
            set({
              sessions: { ...get().sessions, [id]: session },
              activeSessionId: id,
              ...sessionFields(session),
            });
            break;
          }
          case "running":
            patch(id, { status: "running", statusError: null });
            break;
          case "error":
            patch(id, {
              ...pausedStateCleared,
              status: "error",
              statusError: payload.error ?? null,
            });
            break;
          case "stopped": {
            const { sessions, activeSessionId } = get();
            if (!sessions[id]) break;
            const rest = { ...sessions };
            delete rest[id];
            if (id !== activeSessionId) {
              set({ sessions: rest });
              break;
            }
            const next = nextSessionId(sessions, id);
            set({
              sessions: rest,
              activeSessionId: next,
              ...sessionFields(next ? rest[next] : undefined),
            });
            void evaluateWatches();
            break;
          }
        }
      },
    };
  }),
);
