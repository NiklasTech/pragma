import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";

export interface AgentTerminalExit {
  exitCode: number | null;
  signal: string | null;
}

/** What the chat shows of a command a coding CLI runs, through Pragma or itself. */
export interface AgentTerminal {
  output: string;
  /** Whether older output is left out. */
  truncated: boolean;
  /** Null while the command runs. */
  exitStatus: AgentTerminalExit | null;
  /** Whether Pragma runs the command, so the user can stop it here. */
  stoppable: boolean;
}

interface TerminalSnapshot {
  output: string;
  truncated: boolean;
  exitStatus?: AgentTerminalExit | null;
  stoppable: boolean;
}

interface TerminalEvent {
  terminalId: string;
  exitStatus: AgentTerminalExit | null;
}

export const ACP_TERMINAL_EVENT = "acp_terminal_output";
/** The end of the output the chat shows. */
const TAIL_BYTES = 64 * 1024;

const ESC = "\u001b";
const BEL = "\u0007";
// CSI, OSC and other escape sequences, which color or title the output but show nothing.
const ESCAPE_SEQUENCE = new RegExp(
  `${ESC}(?:\\[[0-?]*[ -/]*[@-~]|\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\)|[@-Z\\\\-_])`,
  "g",
);

/// The lines of a command's output as a terminal shows them, without colors; a carriage
/// return starts its line over, as progress bars use it.
export function terminalLines(output: string): string[] {
  const lines = output
    .replace(ESCAPE_SEQUENCE, "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.slice(line.lastIndexOf("\r") + 1));
  while (lines.length > 0 && lines[lines.length - 1].trim() === "") lines.pop();
  return lines;
}

/// How a finished command ended, e.g. "exit 1" or "SIGTERM"; null while it runs.
export function exitLabel(exit: AgentTerminalExit | null): string | null {
  if (!exit) return null;
  if (exit.signal) return exit.signal;
  return exit.exitCode === null ? "ended" : `exit ${exit.exitCode}`;
}

interface AgentTerminalsState {
  /** Null once Pragma forgot the terminal, e.g. after its agent stopped. */
  byId: Record<string, AgentTerminal | null>;
  receive: (terminalId: string, terminal: AgentTerminal | null) => void;
}

export const useAgentTerminalsStore = create<AgentTerminalsState>()((set) => ({
  byId: {},
  receive: (terminalId, terminal) =>
    set((state) => ({ byId: { ...state.byId, [terminalId]: terminal } })),
}));

const watchers = new Map<string, number>();
const loading = new Set<string>();
const reloadAfter = new Set<string>();
let listening: Promise<unknown> | null = null;

async function refresh(terminalId: string): Promise<void> {
  if (loading.has(terminalId)) {
    reloadAfter.add(terminalId);
    return;
  }
  loading.add(terminalId);
  try {
    const snapshot = await invoke<TerminalSnapshot | null>("cli_acp_terminal_output", {
      terminalId,
      tailBytes: TAIL_BYTES,
    });
    useAgentTerminalsStore.getState().receive(
      terminalId,
      snapshot
        ? {
            output: snapshot.output,
            truncated: snapshot.truncated,
            exitStatus: snapshot.exitStatus ?? null,
            stoppable: snapshot.stoppable,
          }
        : null,
    );
  } catch {
    useAgentTerminalsStore.getState().receive(terminalId, null);
  } finally {
    loading.delete(terminalId);
    if (reloadAfter.delete(terminalId) && watchers.has(terminalId)) void refresh(terminalId);
  }
}

// One listener for the whole app; it only fetches the output of terminals a chat shows.
function listenOnce(): void {
  listening ??= listen<TerminalEvent>(ACP_TERMINAL_EVENT, (event) => {
    if (watchers.has(event.payload.terminalId)) void refresh(event.payload.terminalId);
  }).catch(() => {
    listening = null;
  });
}

/// Keeps a terminal's output current while a chat shows it; returns the stop of that.
export function watchAgentTerminal(terminalId: string): () => void {
  listenOnce();
  watchers.set(terminalId, (watchers.get(terminalId) ?? 0) + 1);
  void refresh(terminalId);
  return () => {
    const count = (watchers.get(terminalId) ?? 1) - 1;
    if (count > 0) watchers.set(terminalId, count);
    else watchers.delete(terminalId);
  };
}

/// Stops a command for the user; the coding CLI sees it end.
export async function stopAgentTerminal(terminalId: string): Promise<void> {
  await invoke("cli_acp_stop_terminal", { terminalId });
}
