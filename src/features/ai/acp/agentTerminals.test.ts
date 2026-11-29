import { describe, expect, it } from "vite-plus/test";

import { exitLabel, terminalLines } from "./agentTerminals";

describe("terminalLines", () => {
  it("drops colors and trailing blank lines", () => {
    expect(terminalLines("\u001b[32mok\u001b[0m 3 tests\r\n\u001b]0;title\u0007done\n\n")).toEqual([
      "ok 3 tests",
      "done",
    ]);
  });

  it("starts a line over at a carriage return, as progress bars do", () => {
    expect(terminalLines("10%\r50%\r100%\nnext")).toEqual(["100%", "next"]);
  });

  it("has no lines without output", () => {
    expect(terminalLines("")).toEqual([]);
  });
});

describe("exitLabel", () => {
  it("names the exit code or the signal", () => {
    expect(exitLabel(null)).toBeNull();
    expect(exitLabel({ exitCode: 0, signal: null })).toBe("exit 0");
    expect(exitLabel({ exitCode: null, signal: "SIGTERM" })).toBe("SIGTERM");
    expect(exitLabel({ exitCode: null, signal: null })).toBe("ended");
  });
});
