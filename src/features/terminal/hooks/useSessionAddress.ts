import { useEffect, useState } from "react";

import { findLatestLocalUrl } from "@/features/ai/browser/detect";
import { useRunConfigStore } from "@/shared/stores/runConfig";
import type { TerminalSession } from "@/shared/stores/terminal";

import { attachPtyOutput } from "../ptyOutput";

const SCAN_DELAY_MS = 250;
/** A chunk can cut an address in two, so each scan reads the end of the output again. */
const TAIL_CHARS = 16_384;

function useShellAddress(ptyId: string | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    setUrl(null);
    if (!ptyId) return;
    let tail = "";
    let timer: ReturnType<typeof setTimeout> | null = null;
    const read = (data: string) => {
      tail = (tail + data).slice(-TAIL_CHARS);
      timer ??= setTimeout(() => {
        timer = null;
        const found = findLatestLocalUrl(tail);
        if (found) setUrl(found);
      }, SCAN_DELAY_MS);
    };
    const detach = attachPtyOutput(ptyId, read, read);
    return () => {
      if (timer) clearTimeout(timer);
      detach();
    };
  }, [ptyId]);

  return url;
}

/** The local address a terminal of the code view printed last. */
export function useSessionAddress(session: TerminalSession | undefined): string | null {
  const shell = useShellAddress(session?.type === "shell" ? session.ptyId : undefined);
  const run = useRunConfigStore((state) =>
    session?.type === "run"
      ? (state.processes.find((process) => process.id === session.processId)?.url ?? null)
      : null,
  );
  return session?.type === "run" ? run : shell;
}
