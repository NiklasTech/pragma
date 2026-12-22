import { describe, expect, it } from "vite-plus/test";

import type { UsageWindow } from "../subscription/types";
import { openNotice, reachedStep } from "./limitNotices";

const RESET = 1_791_679_199_997;
const at = (usedPercent: number, resetsAtMs: number | null = RESET): UsageWindow => ({
  id: "five_hour",
  label: "5-hour window",
  usedPercent,
  resetsAtMs,
});

describe("limit notices", () => {
  it("speak up at the threshold, at 95 and at 99", () => {
    expect([89, 90, 94, 95, 98, 99, 100].map((used) => reachedStep(used, 90))).toEqual([
      null,
      90,
      90,
      95,
      95,
      99,
      99,
    ]);
    expect(reachedStep(96, 97)).toBeNull();
    expect(reachedStep(97, 97)).toBe(97);
  });

  it("tell each step once, although the reset time moves with every fetch", () => {
    const seen = { step: 90, resetsAtMs: RESET };
    expect(openNotice(at(91), 90, undefined)).toBe(90);
    expect(openNotice(at(92, RESET + 714), 90, seen)).toBeNull();
    expect(openNotice(at(94, RESET - 1003), 90, seen)).toBeNull();
    expect(openNotice(at(95, RESET + 3), 90, seen)).toBe(95);
    expect(openNotice(at(97), 90, { ...seen, step: 95 })).toBeNull();
    expect(openNotice(at(99), 90, { ...seen, step: 95 })).toBe(99);
    expect(openNotice(at(100), 90, { ...seen, step: 99 })).toBeNull();
  });

  it("start over in the next window", () => {
    const seen = { step: 99, resetsAtMs: RESET };
    expect(openNotice(at(90, RESET + 5 * 3_600_000), 90, seen)).toBe(90);
    expect(openNotice(at(20, RESET + 5 * 3_600_000), 90, seen)).toBeNull();
  });

  it("work without a reset time", () => {
    expect(openNotice(at(92, null), 90, { step: 90, resetsAtMs: null })).toBeNull();
    expect(openNotice(null, 90, undefined)).toBeNull();
  });
});
