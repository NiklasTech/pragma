import { describe, expect, it } from "vite-plus/test";

import { folderToServe, pageUrl, serverFor, serverOfUrl } from "./pageUrl";
import type { LiveServer } from "./store";

function server(root: string, port = 5500, networkUrl: string | null = null): LiveServer {
  return { root, port, url: `http://localhost:${port}/`, spa: false, networkUrl, networkQr: null };
}

describe("folderToServe", () => {
  it("serves a folder itself and a file from its project", () => {
    expect(folderToServe("/p/site", true, [], "/p")).toBe("/p/site");
    expect(folderToServe("/p/site/index.html", false, [], "/p")).toBe("/p");
    expect(folderToServe("/other/a.html", false, [], "/p")).toBe("/other");
    expect(folderToServe("/other/a.html", false, [], null)).toBe("/other");
  });

  it("uses the innermost server that already runs", () => {
    const servers = [server("/p"), server("/p/site", 5501)];
    expect(folderToServe("/p/site/a.html", false, servers, "/p")).toBe("/p/site");
    expect(serverFor(servers, "/p/site-two/a.html")?.root).toBe("/p");
    expect(serverFor(servers, "/elsewhere/a.html")).toBeNull();
  });
});

describe("pageUrl", () => {
  it("names files and folders below the server's folder", () => {
    expect(pageUrl(server("/p"), "/p/my site/a#1.html", false)).toBe(
      "http://localhost:5500/my%20site/a%231.html",
    );
    expect(pageUrl(server("/p"), "/p/docs", true)).toBe("http://localhost:5500/docs/");
    expect(pageUrl(server("/p"), "/p", true)).toBe("http://localhost:5500/");
  });
});

describe("serverOfUrl", () => {
  const servers = [server("/p", 5500, "http://192.168.1.5:5500/")];

  it("recognizes local and network addresses, and no other port or host", () => {
    expect(serverOfUrl(servers, "http://127.0.0.1:5500/a")?.root).toBe("/p");
    expect(serverOfUrl(servers, "http://192.168.1.5:5500/a")?.root).toBe("/p");
    expect(serverOfUrl(servers, "http://localhost:5173/")).toBeNull();
    expect(serverOfUrl(servers, "https://example.com:5500/")).toBeNull();
    expect(serverOfUrl(servers, "nonsense")).toBeNull();
  });
});
