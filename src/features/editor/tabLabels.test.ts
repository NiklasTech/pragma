import { describe, expect, it } from "vite-plus/test";

import { tabFolders } from "./tabLabels";

const tab = (id: string, path: string) => ({ id, path, name: path.split(/[\\/]/).pop() ?? "" });

describe("tabFolders", () => {
  it("names the folder only for files that share a name", () => {
    const folders = tabFolders([
      tab("a", "/work/site/index.html"),
      tab("b", "/work/demo/index.html"),
      tab("c", "/work/site/style.css"),
    ]);
    expect([...folders]).toEqual([
      ["a", "site"],
      ["b", "demo"],
    ]);
  });

  it("goes up until the folders differ", () => {
    const folders = tabFolders([
      tab("a", "/work/one/src/index.ts"),
      tab("b", "/work/two/src/index.ts"),
      tab("c", "C:\\work\\three\\index.ts"),
    ]);
    expect([...folders.values()]).toEqual(["one/src", "two/src", "three"]);
  });

  it("leaves the same file in two views and tabs without a file alone", () => {
    const folders = tabFolders([
      tab("file", "/work/a.ts"),
      tab("diff", "/work/a.ts"),
      { id: "one", name: "orders", path: "" },
      { id: "two", name: "orders", path: "" },
    ]);
    expect(folders.size).toBe(0);
  });
});
