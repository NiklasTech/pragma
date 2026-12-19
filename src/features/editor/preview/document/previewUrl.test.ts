import { describe, expect, it } from "vite-plus/test";
import { previewUrlToPath, relativePath, resolvePreviewUrl } from "./previewUrl";

const doc = "http://127.0.0.1:4100/abc/docs/guide/README.md";

describe("resolvePreviewUrl", () => {
  it("resolves relative paths against the document", () => {
    expect(resolvePreviewUrl("img/logo.png", doc)).toBe(
      "http://127.0.0.1:4100/abc/docs/guide/img/logo.png",
    );
    expect(resolvePreviewUrl("../shared/a.svg", doc)).toBe(
      "http://127.0.0.1:4100/abc/docs/shared/a.svg",
    );
  });

  it("keeps web, data and in-page links", () => {
    expect(resolvePreviewUrl("https://example.com/x.png", doc)).toBe("https://example.com/x.png");
    expect(resolvePreviewUrl("data:image/png;base64,AA", doc)).toBe("data:image/png;base64,AA");
    expect(resolvePreviewUrl("#install", doc)).toBe("#install");
  });

  it("keeps the url while the document has no address yet", () => {
    expect(resolvePreviewUrl("img/logo.png", null)).toBe("img/logo.png");
  });
});

describe("previewUrlToPath", () => {
  const url = "http://127.0.0.1:4000/token/docs/guide.md";

  it("finds the file behind a served address", () => {
    const own = "/repo/docs/guide.md";
    expect(previewUrlToPath("http://127.0.0.1:4000/token/README.md#top", url, own)).toBe(
      "/repo/README.md",
    );
    expect(previewUrlToPath("./my%20page.md", url, own)).toBe("/repo/docs/my page.md");
    expect(previewUrlToPath("./a.md", url, "C:\\repo\\docs\\guide.md")).toBe(
      "C:\\repo\\docs\\a.md",
    );
  });

  it("leaves web addresses and other folders alone", () => {
    expect(previewUrlToPath("https://example.com/a.md", url, "/repo/docs/guide.md")).toBeNull();
    expect(
      previewUrlToPath("http://127.0.0.1:4000/other/a.md", url, "/repo/docs/guide.md"),
    ).toBeNull();
    expect(previewUrlToPath("a.md", null, "/repo/docs/guide.md")).toBeNull();
  });
});

describe("relativePath", () => {
  it("walks up and down between files", () => {
    expect(relativePath("/repo/docs/a.md", "/repo/docs/b.md")).toBe("b.md");
    expect(relativePath("/repo/docs/a.md", "/repo/src/c.ts")).toBe("../src/c.ts");
  });
});
