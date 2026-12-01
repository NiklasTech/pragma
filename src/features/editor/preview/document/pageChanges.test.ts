import { describe, expect, it } from "vite-plus/test";
import { touchesFolder } from "./pageChanges";

describe("touchesFolder", () => {
  it("reloads for the page and the files next to or below it", () => {
    expect(touchesFolder(["/p/site/index.html"], "/p/site")).toBe(true);
    expect(touchesFolder(["/p/site/css/app.css"], "/p/site")).toBe(true);
    expect(touchesFolder(["C:\\p\\site\\app.js"], "C:\\p\\site")).toBe(true);
  });

  it("ignores other folders, also ones that only share the name's start", () => {
    expect(touchesFolder(["/p/other/app.css", "/p/site-old/a.css"], "/p/site")).toBe(false);
  });
});
