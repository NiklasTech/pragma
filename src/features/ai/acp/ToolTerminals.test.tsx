import { describe, expect, it } from "vite-plus/test";
import { renderToStaticMarkup } from "react-dom/server";

import { ToolTerminalList } from "./ToolTerminals";

describe("ToolTerminalList", () => {
  it("shows the last lines of a running command with a stop button", () => {
    const output = Array.from({ length: 10 }, (_, index) => `line ${index + 1}`).join("\n");

    const html = renderToStaticMarkup(
      <ToolTerminalList
        terminalIds={["term-1"]}
        terminals={[{ output, truncated: false, exitStatus: null, stoppable: true }]}
        preview
      />,
    );

    expect(html).toContain("4 earlier lines");
    expect(html).not.toContain("line 4<");
    expect(html).toContain("line 10");
    expect(html).toContain("Running");
    expect(html).toContain("Stop");
  });

  it("shows how a finished command ended, without a stop button", () => {
    const html = renderToStaticMarkup(
      <ToolTerminalList
        terminalIds={["term-1"]}
        terminals={[
          {
            output: "boom\n",
            truncated: false,
            exitStatus: { exitCode: 2, signal: null },
            stoppable: false,
          },
        ]}
        preview={false}
      />,
    );

    expect(html).toContain("boom");
    expect(html).toContain("exit 2");
    expect(html).toContain("text-status-error");
    expect(html).not.toContain("Stop");
  });

  it("has no stop button for a command the CLI runs itself", () => {
    const html = renderToStaticMarkup(
      <ToolTerminalList
        terminalIds={["term-1"]}
        terminals={[{ output: "first\n", truncated: false, exitStatus: null, stoppable: false }]}
        preview
      />,
    );

    expect(html).toContain("first");
    expect(html).toContain("Running");
    expect(html).not.toContain("Stop");
  });

  it("shows the fallback once Pragma forgot the terminal", () => {
    const html = renderToStaticMarkup(
      <ToolTerminalList
        terminalIds={["term-1", "term-2"]}
        terminals={[null, undefined]}
        preview
        fallback={<span>saved output</span>}
      />,
    );

    expect(html).toBe("<span>saved output</span>");
  });
});
