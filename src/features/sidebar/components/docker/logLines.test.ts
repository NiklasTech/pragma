import { describe, expect, it } from "vite-plus/test";

import { filterLogLines } from "./logLines";

describe("filterLogLines", () => {
  it("splits the log into lines without color codes", () => {
    expect(filterLogLines("\u001b[32mready\u001b[0m\r\nlistening on 5432\n", "")).toEqual({
      lines: ["ready", "listening on 5432"],
      total: 2,
    });
  });

  it("keeps the lines that contain the query, ignoring case", () => {
    const log = "INFO start\nERROR disk full\nerror retry\n";
    expect(filterLogLines(log, " error ")).toEqual({
      lines: ["ERROR disk full", "error retry"],
      total: 3,
    });
  });

  it("reads an empty log as no lines", () => {
    expect(filterLogLines("", "x")).toEqual({ lines: [], total: 0 });
  });
});
