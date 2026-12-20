import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import type { HastNode } from "./hast";
import { rehypePictures, resolveSourceSet } from "./pictures";

const doc = "http://127.0.0.1:4100/abc/README.md";

describe("resolveSourceSet", () => {
  it("resolves every address and keeps the descriptors", () => {
    expect(resolveSourceSet("a.png 1x, img/b.png 2x", doc)).toBe(
      "http://127.0.0.1:4100/abc/a.png 1x, http://127.0.0.1:4100/abc/img/b.png 2x",
    );
    expect(resolveSourceSet("https://example.com/w_100,h_50/a.png", doc)).toBe(
      "https://example.com/w_100,h_50/a.png",
    );
  });
});

describe("rehypePictures", () => {
  const source = (media: string) => ({
    type: "element",
    tagName: "source",
    properties: { srcSet: "dark.webp", media } as Record<string, unknown>,
    children: [],
  });

  it("shows the source of the preview's mode, whatever the system prefers", () => {
    const dark = source("(prefers-color-scheme: dark)");
    const light = source("(prefers-color-scheme:light)");
    const wide = source("(min-width: 600px)");
    const tree = { type: "root", children: [dark, light, wide] } as unknown as HastNode;
    rehypePictures({ documentUrl: doc, mode: "dark" })(tree);
    expect(dark.properties).toEqual({
      srcSet: "http://127.0.0.1:4100/abc/dark.webp",
      media: "all",
    });
    expect(light.properties.media).toBe("not all");
    expect(wide.properties.media).toBe("(min-width: 600px)");
  });
});
