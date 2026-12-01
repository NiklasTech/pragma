import { describe, expect, it } from "vite-plus/test";
import { resolvePreviewUrl } from "./previewUrl";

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
