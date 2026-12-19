import { describe, expect, it } from "vite-plus/test";

import type { PresetNode } from "./layoutPresets";
import {
  losesInProject,
  parseTemplateFile,
  serializeTemplateFile,
  templateFileName,
} from "./templateFile";

const layout: PresetNode = {
  type: "split",
  direction: "horizontal",
  sizes: [40, 60],
  children: [
    { type: "pane", start: "shell", name: "Dev", command: "npm run dev", rootPath: "/other" },
    {
      type: "split",
      direction: "vertical",
      sizes: [50, 50],
      children: [
        {
          type: "pane",
          start: "cli",
          cliProviderId: "anthropic-claude",
          cliAccountDir: "/home/me/.claude-2",
          view: "chat",
        },
        { type: "pane", start: "live", path: "site/index.html" },
      ],
    },
  ],
};

const file = (node: unknown) => JSON.stringify({ version: 1, name: "x", layout: node });

describe("project layouts", () => {
  it("come back as they were saved, without what only this machine has", () => {
    const content = serializeTemplateFile({ name: " Web ", layout });
    expect(content).not.toContain("/home/me");
    expect(content).not.toContain("/other");
    const read = parseTemplateFile(content);
    expect(read.name).toBe("Web");
    expect(read.layout).toMatchObject({
      sizes: [40, 60],
      children: [
        { start: "shell", name: "Dev", command: "npm run dev" },
        {
          children: [
            { start: "cli", view: "chat" },
            { start: "live", path: "site/index.html" },
          ],
        },
      ],
    });
    expect([losesInProject(layout), losesInProject(read.layout)]).toEqual([true, false]);
  });

  it("evens out missing or broken sizes", () => {
    const read = parseTemplateFile(
      file({ direction: "vertical", children: [{ start: "shell" }, { start: "empty" }] }),
    );
    expect(read.layout).toMatchObject({ sizes: [50, 50] });
  });

  it("says what is wrong with a file", () => {
    expect(() => parseTemplateFile("{")).toThrow("not valid JSON");
    expect(() => parseTemplateFile('{"version":2}')).toThrow('"version" must be 1');
    expect(() => parseTemplateFile(file({ start: "rocket" }))).toThrow('Unknown "start"');
    expect(() => parseTemplateFile(file({ start: "cli" }))).toThrow('needs "cli"');
    const nine = { direction: "vertical", children: Array(9).fill({ start: "shell" }) };
    expect(() => parseTemplateFile(file(nine))).toThrow("at most 8 panes");
  });

  it("refuses what a repository must not ask for", () => {
    for (const path of ["../secret", "/etc", "C:\\x", "a/../../b"]) {
      expect(() => parseTemplateFile(file({ start: "live", path }))).toThrow("inside the project");
    }
    expect(() => parseTemplateFile(file({ start: "browser", url: "file:///etc" }))).toThrow(
      "http or https",
    );
    expect(() => parseTemplateFile(file({ start: "shell", command: "a\nb" }))).toThrow("one line");
  });

  it("names the file after the layout", () => {
    expect(templateFileName("2 Terminals, 3 Agents!")).toBe("2-terminals-3-agents.json");
    expect(templateFileName("../..")).toBe("layout.json");
  });
});
