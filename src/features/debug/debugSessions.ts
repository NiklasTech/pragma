import type { DebugScope, DebugStackFrame, DebugVariable } from "./client";
import type { ConsoleEntry } from "./debugConsole";

/** What the Debug view shows of a session: the selected one's, or the idle state. */
export interface ShownSession {
  sessionName: string | null;
  status: "inactive" | "starting" | "running" | "error";
  statusError: string | null;
  isStopped: boolean;
  stopReason: string | null;
  stoppedThreadId: number | null;
  frames: DebugStackFrame[];
  selectedFrameId: number | null;
  scopes: Record<number, DebugScope[]>;
  variables: Record<number, DebugVariable[]>;
  consoleEntries: ConsoleEntry[];
}

/** One debug session; several can run at once. */
export interface DebugSessionView extends ShownSession {
  id: string;
  sessionName: string;
  adapter: string | null;
  status: "starting" | "running" | "error";
}

export const pausedStateCleared = {
  isStopped: false,
  stopReason: null,
  stoppedThreadId: null,
  frames: [],
  selectedFrameId: null,
  scopes: {},
  variables: {},
} satisfies Partial<ShownSession>;

export function newSession(id: string, name: string, adapter: string | null): DebugSessionView {
  return {
    id,
    sessionName: name,
    adapter,
    status: "starting",
    statusError: null,
    ...pausedStateCleared,
    consoleEntries: [],
  };
}

/** What the store shows for `session`, or the idle state when none is selected. */
export function sessionFields(session: DebugSessionView | undefined): ShownSession {
  if (!session) {
    return {
      sessionName: null,
      status: "inactive",
      statusError: null,
      ...pausedStateCleared,
      consoleEntries: [],
    };
  }
  const { id: _id, adapter: _adapter, ...fields } = session;
  return fields;
}

/** The session to select after `removed` ended: the newest of the others. */
export function nextSessionId(
  sessions: Record<string, DebugSessionView>,
  removed: string,
): string | null {
  const ids = Object.keys(sessions)
    .filter((id) => id !== removed)
    .sort((a, b) => Number(a) - Number(b));
  return ids[ids.length - 1] ?? null;
}

/** The session an agent or the user names: by name, else the selected one. */
export function findSession(
  sessions: Record<string, DebugSessionView>,
  name: string,
  selected: string | null,
): DebugSessionView | undefined {
  if (!name) return selected ? sessions[selected] : undefined;
  const all = Object.values(sessions);
  return all.find((session) => session.sessionName === name) ?? sessions[name];
}
