import { create } from "zustand";

import { errorText } from "@/shared/lib/errorText";

import { databaseApi } from "./api";
import { useConnectionsStore } from "./connections";
import type { DatabaseSchema, DatabaseTable } from "./types";

export interface LiveDatabase {
  state: "opening" | "open" | "failed";
  version: string | null;
  schemas: DatabaseSchema[];
  error: string | null;
}

interface LiveState {
  byId: Record<string, LiveDatabase>;
  /** Connects when needed; resolves once the tables are known or connecting failed. */
  open: (id: string) => Promise<void>;
  /** Reads the list of tables again. */
  refresh: (id: string) => Promise<void>;
  close: (id: string) => Promise<void>;
  /** Connects anew with changed settings; what consoles did not commit is rolled back. */
  reconnect: (id: string) => Promise<void>;
}

const opening = new Map<string, Promise<void>>();

/** Which databases are connected right now, and what is in them. */
export const useLiveDatabases = create<LiveState>((set, get) => {
  const put = (id: string, database: LiveDatabase) =>
    set((state) => ({ byId: { ...state.byId, [id]: database } }));

  const connect = async (id: string) => {
    const connection = useConnectionsStore.getState().connections.find((item) => item.id === id);
    if (!connection) return;
    put(id, { state: "opening", version: null, schemas: [], error: null });
    try {
      const { version } = await databaseApi.connect(connection);
      const schemas = await databaseApi.schemas(id);
      put(id, { state: "open", version, schemas, error: null });
    } catch (error) {
      put(id, { state: "failed", version: null, schemas: [], error: errorText(error) });
    }
  };

  return {
    byId: {},

    open: (id) => {
      const running = opening.get(id);
      if (running) return running;
      if (get().byId[id]?.state === "open") return Promise.resolve();
      const started = connect(id).finally(() => opening.delete(id));
      opening.set(id, started);
      return started;
    },

    refresh: async (id) => {
      const current = get().byId[id];
      if (current?.state !== "open") return get().open(id);
      try {
        put(id, { ...current, schemas: await databaseApi.schemas(id), error: null });
      } catch (error) {
        put(id, { state: "failed", version: null, schemas: [], error: errorText(error) });
      }
    },

    reconnect: connect,

    close: async (id) => {
      set((state) => {
        const { [id]: _closed, ...rest } = state.byId;
        return { byId: rest };
      });
      await databaseApi.disconnect(id);
    },
  };
});

export function findTable(
  database: LiveDatabase | undefined,
  schema: string,
  table: string,
): DatabaseTable | undefined {
  return database?.schemas
    .find((item) => item.name === schema)
    ?.tables.find((item) => item.name === table);
}
