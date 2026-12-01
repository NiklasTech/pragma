import { describe, expect, it } from "vite-plus/test";

import { findServerUrl, serverUrlLabel } from "./serverUrl";

describe("findServerUrl", () => {
  it("takes the local address and skips the network one", () => {
    expect(
      findServerUrl([
        "  VITE v7.0.0  ready in 312 ms",
        "  ➜  Local:   http://localhost:5173/",
        "  ➜  Network: http://192.168.1.20:5173/",
      ]),
    ).toBe("http://localhost:5173/");
  });

  it("opens an any-address server on localhost", () => {
    expect(findServerUrl(["Serving HTTP on :: port 5260 (http://[::]:5260/) ..."])).toBe(
      "http://localhost:5260/",
    );
    expect(findServerUrl(["Listening on http://0.0.0.0:8000."])).toBe("http://localhost:8000");
  });

  it("keeps 127.0.0.1, https and a path", () => {
    expect(findServerUrl(["Uvicorn running on https://127.0.0.1:8443/docs (Press CTRL+C)"])).toBe(
      "https://127.0.0.1:8443/docs",
    );
  });

  it("ignores web links and output without an address", () => {
    expect(findServerUrl(["See https://vite.dev/config", "compiled 12 files"])).toBeNull();
  });
});

describe("serverUrlLabel", () => {
  it("shows host and port", () => {
    expect(serverUrlLabel("http://localhost:5173/")).toBe("localhost:5173");
    expect(serverUrlLabel("http://localhost/")).toBe("localhost");
  });
});
