import { describe, expect, it } from "vite-plus/test";

import { inspectFacts } from "./inspectFacts";

describe("inspectFacts", () => {
  it("reads env, mounts, labels and networks from inspect data", () => {
    const facts = inspectFacts({
      Config: {
        Env: ["PGDATA=/data", "PATH=/usr/bin"],
        Labels: { "com.docker.compose.service": "db", "a.b": "c" },
      },
      Mounts: [
        { Type: "volume", Name: "pgdata", Source: "/var/lib/x", Destination: "/data", RW: true },
        { Type: "bind", Source: "/src", Destination: "/app", RW: false },
      ],
      NetworkSettings: {
        Networks: { app_default: { IPAddress: "172.18.0.2", Aliases: ["db", null] } },
      },
    });

    expect(facts).toEqual({
      env: ["PATH=/usr/bin", "PGDATA=/data"],
      mounts: [
        { source: "pgdata", destination: "/data", kind: "volume", readOnly: false },
        { source: "/src", destination: "/app", kind: "bind", readOnly: true },
      ],
      labels: [
        ["a.b", "c"],
        ["com.docker.compose.service", "db"],
      ],
      networks: [{ name: "app_default", ip: "172.18.0.2", aliases: ["db"] }],
    });
  });

  it("reads anything else as empty", () => {
    expect(inspectFacts(null)).toEqual({ env: [], mounts: [], labels: [], networks: [] });
    expect(inspectFacts({ Config: { Env: "x" }, Mounts: {} }).env).toEqual([]);
  });
});
