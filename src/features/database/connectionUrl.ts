import { DEFAULT_PORTS } from "./engines";
import type { ServerTarget, TlsMode } from "./types";

const ENGINE_OF_SCHEME: Record<string, ServerTarget["engine"]> = {
  postgres: "postgres",
  postgresql: "postgres",
  mysql: "mysql",
  mariadb: "mysql",
};

const TLS_OF_MODE: Record<string, TlsMode> = {
  disable: "off",
  disabled: "off",
  allow: "prefer",
  prefer: "prefer",
  preferred: "prefer",
  require: "require",
  required: "require",
  "verify-ca": "verify",
  "verify-full": "verify",
  verify_ca: "verify",
  verify_identity: "verify",
};

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/**
 * Reads an address such as `postgres://user:password@host:5432/name?sslmode=require`, also with a
 * driver in its scheme such as `postgresql+psycopg`. Null for anything else.
 */
export function parseConnectionUrl(
  text: string,
): { target: ServerTarget; password: string | null } | null {
  const match = /^([a-z]+)(?:\+[a-z0-9_]+)?:\/\/(.+)$/i.exec(text.trim());
  const engine = match && ENGINE_OF_SCHEME[match[1].toLowerCase()];
  if (!match || !engine) return null;
  let url: URL;
  try {
    // Only schemes browsers know are split into host and port everywhere.
    url = new URL(`http://${match[2]}`);
  } catch {
    return null;
  }
  if (!url.hostname) return null;
  const mode = url.searchParams.get("sslmode") ?? url.searchParams.get("ssl-mode");
  // The port of http itself is dropped by the parser.
  const port = /^[^/?#]*:80(?:[/?#]|$)/.test(match[2].replace(/^[^/?#]*@/, "")) ? 80 : null;
  return {
    target: {
      engine,
      host: url.hostname.replace(/^\[(.*)\]$/, "$1"),
      port: port ?? (url.port ? Number(url.port) : DEFAULT_PORTS[engine]),
      user: decode(url.username) || (engine === "postgres" ? "postgres" : "root"),
      database: decode(url.pathname.slice(1)),
      tls: (mode && TLS_OF_MODE[mode.toLowerCase()]) || "prefer",
      readOnly: false,
    },
    password: url.password ? decode(url.password) : null,
  };
}
