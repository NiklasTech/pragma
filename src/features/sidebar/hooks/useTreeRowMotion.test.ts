import { describe, expect, it } from "vite-plus/test";
import type { VisibleFileNode } from "@/shared/stores/fileExplorer";
import { treeRowMotion } from "./useTreeRowMotion";

function rows(...paths: string[]): VisibleFileNode[] {
  return paths.map((path) => ({
    node: { path, name: path, isDirectory: false, isFile: true },
    depth: path.split("/").length - 1,
  }));
}

describe("treeRowMotion", () => {
  it("slides rows and fades in only the children a folder reveals", () => {
    const motion = treeRowMotion(rows("src", "README.md"), rows("src", "src/a.ts", "README.md"));
    expect(motion.slide).toBe(true);
    expect(motion.isRevealed("src/a.ts")).toBe(true);
    expect(motion.isRevealed("README.md")).toBe(false);
  });

  it("slides rows up without fading when a folder closes", () => {
    const motion = treeRowMotion(rows("src", "src/a.ts", "README.md"), rows("src", "README.md"));
    expect(motion.slide).toBe(true);
    expect(motion.isRevealed("README.md")).toBe(false);
  });

  it("stays still when the row count is unchanged or the tree first loads", () => {
    expect(treeRowMotion(rows("a.ts"), rows("b.ts")).slide).toBe(false);
    expect(treeRowMotion([], rows("a.ts", "b.ts")).slide).toBe(false);
  });
});
