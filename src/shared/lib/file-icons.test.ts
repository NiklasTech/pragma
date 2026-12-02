import { describe, expect, it } from "vite-plus/test";
import { getFileIconPath } from "./file-icons";

const icon = (name: string) => getFileIconPath(name).split("/").pop();

describe("getFileIconPath", () => {
  it("uses the icon of the longest known extension", () => {
    expect(icon("types.d.ts")).toBe("typescript-def.svg");
    expect(icon("math.test.ts")).toBe("test-ts.svg");
    expect(icon("math.ts")).toBe("typescript.svg");
  });

  it("prefers an exact file name over the extension", () => {
    expect(icon(".env.local")).not.toBe(icon("x.local"));
    expect(icon("package.json")).not.toBe(icon("data.json"));
  });

  it("falls back to the generic file icon", () => {
    expect(icon("unknown.zzz")).toBe("file.svg");
  });
});
