import { describe, expect, it } from "vite-plus/test";

import { isPathInside, normalizePath } from "./paths";

const ROOT = "/workspace";

describe("paths", () => {
  it("collapses parent traversal", () => {
    expect(normalizePath("/workspace/../outside")).toBe("/outside");
    expect(normalizePath("C:\\work\\..\\secret")).toBe("C:/secret");
  });

  it("treats the root itself as inside", () => {
    expect(isPathInside(ROOT, ROOT)).toBe(true);
    expect(isPathInside(ROOT, `${ROOT}/src/a.ts`)).toBe(true);
    expect(isPathInside(ROOT, "/workspace-evil/a.ts")).toBe(false);
  });
});
