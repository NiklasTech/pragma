import { describe, expect, it } from "vite-plus/test";

import { formatUsage } from "./runUsage";

describe("formatUsage", () => {
  it("rounds CPU and shows memory in MB, or GB from 1 GB on", () => {
    expect(formatUsage({ cpuPercent: 12.4, memoryBytes: 148 * 1024 * 1024 })).toBe("12% · 148 MB");
    expect(formatUsage({ cpuPercent: 0, memoryBytes: 1.5 * 1024 ** 3 })).toBe("0% · 1.5 GB");
  });
});
