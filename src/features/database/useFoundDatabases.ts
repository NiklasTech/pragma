import { useCallback, useEffect, useMemo, useState } from "react";

import { databaseApi } from "./api";
import type { DatabaseConnection, DatabaseTarget, FoundServer } from "./types";

/** Something the project seems to use and that is not in the list of databases yet. */
export type FoundDatabase =
  | { kind: "file"; key: string; path: string }
  | { kind: "server"; key: string; server: FoundServer };

const localHost = (host: string) => (host === "localhost" || host === "::1" ? "127.0.0.1" : host);

/** Whether a connection already leads to the same database on the same server. */
export function isSameServer(target: DatabaseTarget, { spec, engine }: FoundServer): boolean {
  return (
    target.engine === engine &&
    localHost(target.host) === localHost(spec.host) &&
    target.port === spec.port &&
    target.user === spec.user &&
    target.database === spec.database
  );
}

/** Databases found in a project: SQLite files, addresses in `.env` files and containers. */
export function useFoundDatabases(rootPath: string | null, connections: DatabaseConnection[]) {
  const [files, setFiles] = useState<string[]>([]);
  const [servers, setServers] = useState<FoundServer[]>([]);

  const look = useCallback(() => {
    if (!rootPath) return;
    // Files are there at once, while asking Docker can take a moment.
    databaseApi
      .findFiles(rootPath)
      .then(setFiles)
      .catch(() => setFiles([]));
    databaseApi
      .findServers(rootPath)
      .then(setServers)
      .catch(() => setServers([]));
  }, [rootPath]);

  useEffect(() => {
    setFiles([]);
    setServers([]);
    look();
  }, [look]);

  const found = useMemo((): FoundDatabase[] => {
    const isOpen = (path: string) =>
      connections.some(({ target }) => target.engine === "sqlite" && target.path === path);
    const isKnown = (server: FoundServer) =>
      connections.some(({ target }) => isSameServer(target, server));
    return [
      ...servers
        .filter((server) => !isKnown(server))
        .map((server): FoundDatabase => ({ kind: "server", key: server.id, server })),
      ...files
        .filter((path) => !isOpen(path))
        .map((path): FoundDatabase => ({ kind: "file", key: path, path })),
    ];
  }, [files, servers, connections]);

  return { found, look };
}
