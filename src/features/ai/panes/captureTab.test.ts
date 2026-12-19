import { describe, expect, it } from "vite-plus/test";

import type { LiveServer } from "@/features/live-server/store";

import { browserPane } from "./captureTab";

const server = (root: string): LiveServer => ({
  root,
  port: 5500,
  url: "http://localhost:5500/",
  spa: false,
  networkUrl: null,
  networkQr: null,
});

describe("browserPane", () => {
  it("keeps a page of the project's live server by its path", () => {
    const url = "http://localhost:5500/my%20site/index.html";
    expect(browserPane(url, "/p", [server("/p")])).toEqual({
      type: "pane",
      start: "live",
      path: "my site/index.html",
    });
    expect(browserPane("http://localhost:5500/", "/p", [server("/p/docs")])).toEqual({
      type: "pane",
      start: "live",
      path: "docs",
    });
  });

  it("keeps any other page by its address", () => {
    const url = "http://localhost:3000/a";
    expect(browserPane(url, "/p", [server("/p")])).toEqual({ type: "pane", start: "browser", url });
    expect(browserPane("http://localhost:5500/", "/p", [server("/q")]).start).toBe("browser");
    expect(browserPane(null, "/p", [])).toEqual({ type: "pane", start: "empty" });
  });
});
