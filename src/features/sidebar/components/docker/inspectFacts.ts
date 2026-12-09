/** The parts of `docker inspect` the details sheet shows, read without trusting its shape. */
export interface InspectFacts {
  env: string[];
  mounts: { source: string; destination: string; kind: string; readOnly: boolean }[];
  labels: [string, string][];
  networks: { name: string; ip: string; aliases: string[] }[];
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function inspectFacts(inspect: unknown): InspectFacts {
  const root = record(inspect);
  const config = record(root.Config);
  const networks = record(record(root.NetworkSettings).Networks);
  return {
    env: list(config.Env).map(text).filter(Boolean).sort(),
    mounts: list(root.Mounts).map((item) => {
      const mount = record(item);
      return {
        source: text(mount.Name) || text(mount.Source),
        destination: text(mount.Destination),
        kind: text(mount.Type),
        readOnly: mount.RW === false,
      };
    }),
    labels: Object.entries(record(config.Labels))
      .map(([key, value]): [string, string] => [key, text(value)])
      .sort(([a], [b]) => a.localeCompare(b)),
    networks: Object.entries(networks).map(([name, value]) => {
      const network = record(value);
      return {
        name,
        ip: text(network.IPAddress),
        aliases: list(network.Aliases).map(text).filter(Boolean),
      };
    }),
  };
}
