import { create } from "zustand";
import { persist } from "zustand/middleware";

import type { UsageWindow } from "../subscription/types";

/** After the first notice at the user's threshold, the plan speaks up again at these shares. */
const LATER_STEPS = [95, 99];
/** The CLI reports a reset time that moves a little with every fetch; a new window is hours away. */
const SAME_RESET_MS = 30 * 60_000;

export interface LimitNotice {
  /** The share the user was already told about. */
  step: number;
  resetsAtMs: number | null;
}

interface LimitNoticesState {
  /** By account and usage window, so one answer counts for every pane of the account. */
  seen: Record<string, LimitNotice>;
}

/** Kept over a restart, which is no reason to tell the same again. */
export const useLimitNotices = create<LimitNoticesState>()(
  persist(() => ({ seen: {} }), { name: "pragma.limitNotices.v1" }),
);

export function noticeKey(account: string, window: UsageWindow): string {
  return `${account}#${window.id}`;
}

function sameWindow(notice: LimitNotice, window: UsageWindow): boolean {
  if (notice.resetsAtMs === null || window.resetsAtMs === null) {
    return notice.resetsAtMs === window.resetsAtMs;
  }
  return Math.abs(notice.resetsAtMs - window.resetsAtMs) < SAME_RESET_MS;
}

/** The highest step the window has reached, or null below the threshold. */
export function reachedStep(usedPercent: number, threshold: number): number | null {
  const steps = [threshold, ...LATER_STEPS.filter((step) => step > threshold)];
  return steps.filter((step) => usedPercent >= step).pop() ?? null;
}

/** The step to tell the user about now, or null when they know it already. */
export function openNotice(
  window: UsageWindow | null,
  threshold: number,
  seen: LimitNotice | undefined,
): number | null {
  if (!window) return null;
  const step = reachedStep(window.usedPercent, threshold);
  if (step === null) return null;
  return seen && sameWindow(seen, window) && seen.step >= step ? null : step;
}

export function markNoticeSeen(key: string, step: number, window: UsageWindow): void {
  useLimitNotices.setState((state) => ({
    seen: { ...state.seen, [key]: { step, resetsAtMs: window.resetsAtMs } },
  }));
}
