import { describe, expect, it } from "vite-plus/test";

import { DEFAULT_VIEW, frameSize } from "./frameSize";

const pane = { width: 600, height: 422 };

describe("frameSize", () => {
  it("fills the pane and lays the page out larger when zoomed out", () => {
    expect(frameSize(pane, DEFAULT_VIEW)).toEqual({ width: 600, height: 422, scale: 1 });
    expect(frameSize(pane, { ...DEFAULT_VIEW, zoom: 50 })).toEqual({
      width: 1200,
      height: 844,
      scale: 0.5,
    });
  });

  it("keeps a device's size, scales it to fit and never enlarges it", () => {
    expect(frameSize(pane, { ...DEFAULT_VIEW, deviceId: "phone" })).toEqual({
      width: 390,
      height: 844,
      scale: 0.5,
    });
    const roomy = { width: 3000, height: 3000 };
    expect(frameSize(roomy, { ...DEFAULT_VIEW, deviceId: "laptop" }).scale).toBe(1);
  });

  it("turns a device", () => {
    const phone = frameSize(pane, { ...DEFAULT_VIEW, deviceId: "phone", rotated: true });
    expect([phone.width, phone.height]).toEqual([844, 390]);
  });
});
