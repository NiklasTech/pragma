import { create } from "zustand";

interface HandoffState {
  /** When each session's CLI stopped at its usage limit. */
  limitHit: Record<string, number>;
  /** When a session waiting for the reset gets its "continue". */
  waitingUntil: Record<string, number>;
}

export const useHandoffStore = create<HandoffState>()(() => ({
  limitHit: {},
  waitingUntil: {},
}));

function setEntry(key: keyof HandoffState, sessionId: string, value: number | null): void {
  useHandoffStore.setState((state) => {
    const next = { ...state[key] };
    if (value === null) delete next[sessionId];
    else next[sessionId] = value;
    return { [key]: next };
  });
}

export function markLimitHit(sessionId: string): void {
  setEntry("limitHit", sessionId, Date.now());
}

export function clearLimitHit(sessionId: string): void {
  setEntry("limitHit", sessionId, null);
}

export function setWaitingUntil(sessionId: string, at: number | null): void {
  setEntry("waitingUntil", sessionId, at);
}
