import { useEffect, useState } from "react";

import { requestFrameConsole, type BrowserConsoleEntry } from "./console";
import { browserFrame } from "./frames";

const POLL_MS = 1500;
const NONE: BrowserConsoleEntry[] = [];

/** What the page in the pane logged since it loaded, read again every moment. */
export function useFrameConsole(leafId: string, enabled: boolean): BrowserConsoleEntry[] {
  const [entries, setEntries] = useState(NONE);

  useEffect(() => {
    if (!enabled) return;
    let current = true;
    let timer = 0;
    const read = async () => {
      const frame = browserFrame(leafId);
      if (frame && !document.hidden) {
        // A page that is still loading or failed to load does not answer.
        const snapshot = await requestFrameConsole(frame).catch(() => null);
        if (!current) return;
        const next = snapshot?.entries ?? NONE;
        setEntries((shown) => (sameEntries(shown, next) ? shown : next));
      }
      if (current) timer = window.setTimeout(() => void read(), POLL_MS);
    };
    void read();
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [leafId, enabled]);

  return enabled ? entries : NONE;
}

function sameEntries(a: BrowserConsoleEntry[], b: BrowserConsoleEntry[]): boolean {
  return (
    a.length === b.length &&
    a[0]?.time === b[0]?.time &&
    a[a.length - 1]?.time === b[b.length - 1]?.time
  );
}
