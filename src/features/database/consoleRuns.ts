import { create } from "zustand";

import { errorText } from "@/shared/lib/errorText";

import { databaseApi } from "./api";
import { useConnectionsStore } from "./connections";
import { useLiveDatabases } from "./live";
import type { StatementResult } from "./types";

export const ROW_LIMIT = 1000;

export interface RunResult extends StatementResult {
  sql: string;
}

export interface ConsoleRun {
  running: boolean;
  results: RunResult[];
  /** The result shown. */
  selected: number;
  /** The run as a whole failed, for example because the database is gone. */
  error: string | null;
}

const IDLE: ConsoleRun = { running: false, results: [], selected: 0, error: null };

interface ConsoleRunsState {
  byConsole: Record<string, ConsoleRun>;
  run: (connectionId: string, consoleId: string, statements: string[]) => Promise<void>;
  select: (consoleId: string, index: number) => void;
  /** Ends the console's connection, which rolls back what was not committed. */
  close: (connectionId: string, consoleId: string) => void;
}

const changesSchema = (sql: string) => /^\s*(create|drop|alter)\b/i.test(sql);

export const useConsoleRuns = create<ConsoleRunsState>((set, get) => {
  const put = (id: string, change: Partial<ConsoleRun>) =>
    set((state) => ({
      byConsole: { ...state.byConsole, [id]: { ...(state.byConsole[id] ?? IDLE), ...change } },
    }));

  return {
    byConsole: {},

    run: async (connectionId, consoleId, statements) => {
      if (statements.length === 0 || get().byConsole[consoleId]?.running) return;
      put(consoleId, { running: true, error: null });
      try {
        await useLiveDatabases.getState().open(connectionId);
        const at = Date.now();
        const found = await databaseApi.run(connectionId, consoleId, statements, ROW_LIMIT);
        const results = found.map((result, index) => ({ ...result, sql: statements[index] }));
        // The last table is what most people ran the statements for; an error comes first.
        const failed = results.findIndex((result) => result.error !== null);
        const table = results.map((result) => result.columns.length > 0).lastIndexOf(true);
        const selected = failed !== -1 ? failed : Math.max(0, table);
        put(consoleId, { running: false, results, selected });
        useConnectionsStore.getState().record(
          results.map(({ sql, durationMs, error }) => ({
            connectionId,
            sql,
            at,
            durationMs,
            error,
          })),
        );
        if (results.some((result) => result.error === null && changesSchema(result.sql))) {
          void useLiveDatabases.getState().refresh(connectionId);
        }
      } catch (error) {
        put(consoleId, { running: false, results: [], error: errorText(error) });
      }
    },

    select: (consoleId, index) => put(consoleId, { selected: index }),

    close: (connectionId, consoleId) => {
      set((state) => {
        const { [consoleId]: _closed, ...rest } = state.byConsole;
        return { byConsole: rest };
      });
      void databaseApi.closeConsole(connectionId, consoleId);
    },
  };
});

export function useConsoleRun(consoleId: string): ConsoleRun {
  return useConsoleRuns((state) => state.byConsole[consoleId]) ?? IDLE;
}
