import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { getWindowScope } from "@/shared/lib/windowScope";
import { crossWindowSync } from "@/shared/stores/sync/crossWindowSync";

import type { DatabaseConnection } from "./types";

export interface SqlConsole {
  id: string;
  connectionId: string;
  name: string;
  sql: string;
}

export interface QueryRecord {
  connectionId: string;
  sql: string;
  /** When it ran, in milliseconds. */
  at: number;
  durationMs: number;
  error: string | null;
}

const MAX_HISTORY = 200;

interface ConnectionsState {
  connections: DatabaseConnection[];
  consoles: SqlConsole[];
  /** Newest first. */
  history: QueryRecord[];
}

interface ConnectionsActions {
  /** Adds a SQLite file to a project, or returns the connection it already has. */
  addSqlite: (rootPath: string, path: string) => DatabaseConnection;
  update: (id: string, change: Partial<Pick<DatabaseConnection, "name" | "target">>) => void;
  remove: (id: string) => void;
  addConsole: (connectionId: string, sql?: string) => SqlConsole;
  updateConsole: (id: string, change: Partial<Pick<SqlConsole, "name" | "sql">>) => void;
  removeConsole: (id: string) => void;
  record: (entries: QueryRecord[]) => void;
}

const baseName = (path: string) => path.split(/[\\/]/).pop() || path;

/** "Console 1", "Console 2" and so on, the first number that is free. */
function nextConsoleName(consoles: SqlConsole[]): string {
  const taken = new Set(consoles.map((item) => item.name));
  let number = 1;
  while (taken.has(`Console ${number}`)) number += 1;
  return `Console ${number}`;
}

export const useConnectionsStore = create<ConnectionsState & ConnectionsActions>()(
  persist(
    crossWindowSync<ConnectionsState & ConnectionsActions>(
      "databases",
      getWindowScope(),
    )((set, get) => ({
      connections: [],
      consoles: [],
      history: [],

      addSqlite: (rootPath, path) => {
        const existing = get().connections.find(
          (item) => item.rootPath === rootPath && item.target.path === path,
        );
        if (existing) return existing;
        const connection: DatabaseConnection = {
          id: crypto.randomUUID(),
          name: baseName(path),
          rootPath,
          target: { engine: "sqlite", path, readOnly: false },
        };
        set((state) => ({ connections: [...state.connections, connection] }));
        return connection;
      },

      update: (id, change) =>
        set((state) => ({
          connections: state.connections.map((item) =>
            item.id === id ? { ...item, ...change } : item,
          ),
        })),

      remove: (id) =>
        set((state) => ({
          connections: state.connections.filter((item) => item.id !== id),
          consoles: state.consoles.filter((item) => item.connectionId !== id),
          history: state.history.filter((item) => item.connectionId !== id),
        })),

      addConsole: (connectionId, sql = "") => {
        const own = get().consoles.filter((item) => item.connectionId === connectionId);
        const added = {
          id: crypto.randomUUID(),
          connectionId,
          name: nextConsoleName(own),
          sql,
        };
        set((state) => ({ consoles: [...state.consoles, added] }));
        return added;
      },

      updateConsole: (id, change) =>
        set((state) => ({
          consoles: state.consoles.map((item) => (item.id === id ? { ...item, ...change } : item)),
        })),

      removeConsole: (id) =>
        set((state) => ({ consoles: state.consoles.filter((item) => item.id !== id) })),

      record: (entries) =>
        set((state) => ({
          history: [...[...entries].reverse(), ...state.history].slice(0, MAX_HISTORY),
        })),
    })),
    {
      name: `pragma.databases.v1.${getWindowScope()}`,
      storage: createJSONStorage(() => localStorage),
    },
  ),
);
