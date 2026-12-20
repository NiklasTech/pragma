import { isPathInside, normalizePath } from "@/features/ai/named-agents/folders";

import type { LiveServer } from "./store";

const HTML_FILE = /\.html?$/i;

export function isHtmlPath(path: string): boolean {
  return HTML_FILE.test(path);
}

export function parentOf(path: string): string {
  return path.replace(/[\\/][^\\/]*$/, "") || "/";
}

/** The running server whose folder holds the path; the innermost one wins. */
export function serverFor(servers: readonly LiveServer[], path: string): LiveServer | null {
  return servers
    .filter((server) => isPathInside(server.root, path))
    .reduce<LiveServer | null>(
      (best, server) => (!best || server.root.length > best.root.length ? server : best),
      null,
    );
}

/**
 * The folder to serve: a folder itself, and for a file the project it belongs to, so addresses
 * such as `/assets/app.css` work; a file outside the project is served from its own folder.
 */
export function folderToServe(
  path: string,
  isDirectory: boolean,
  servers: readonly LiveServer[],
  projectRoot: string | null,
): string {
  if (isDirectory) return path;
  const running = serverFor(servers, path);
  if (running) return running.root;
  return projectRoot && isPathInside(projectRoot, path) ? projectRoot : parentOf(path);
}

/** The address of a file or folder on its server. */
export function pageUrl(server: LiveServer, path: string, isDirectory: boolean): string {
  const root = normalizePath(server.root);
  const relative = normalizePath(path).slice(root.length).replace(/^\//, "");
  if (!relative) return server.url;
  const address = relative.split("/").map(encodeURIComponent).join("/");
  return `${server.url}${address}${isDirectory ? "/" : ""}`;
}

/** The live server an address belongs to, whether it names this computer or the network. */
export function serverOfUrl(servers: readonly LiveServer[], url: string): LiveServer | null {
  try {
    const { origin, hostname, port } = new URL(url);
    const local = hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
    return (
      servers.find(
        (server) =>
          (local && port === String(server.port)) ||
          (server.networkUrl !== null && new URL(server.networkUrl).origin === origin),
      ) ?? null
    );
  } catch {
    return null;
  }
}
