import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { onSearchFocus, requestSearchFocus } from "./searchFocus";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", new EventTarget());
});
afterEach(() => {
  vi.advanceTimersByTime(2000);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("search focus", () => {
  it("skips a hidden search and stops at the visible one", () => {
    const hidden = vi.fn(() => false);
    const visible = vi.fn(() => true);
    onSearchFocus(hidden);
    onSearchFocus(visible);
    requestSearchFocus();
    vi.advanceTimersByTime(500);
    expect(hidden).toHaveBeenCalledTimes(1);
    expect(visible).toHaveBeenCalledTimes(1);
  });

  it("reaches a panel that mounts after the request", () => {
    requestSearchFocus();
    const focus = vi.fn(() => true);
    onSearchFocus(focus);
    vi.advanceTimersByTime(500);
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it("gives up after a second, so a later panel does not take the focus", () => {
    requestSearchFocus();
    vi.advanceTimersByTime(1500);
    const focus = vi.fn(() => true);
    onSearchFocus(focus);
    vi.advanceTimersByTime(500);
    expect(focus).not.toHaveBeenCalled();
  });
});
