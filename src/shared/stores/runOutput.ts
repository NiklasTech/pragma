import { stripAnsi } from "@/shared/lib/ansi";

export const MAX_RUN_OUTPUT_LINES = 5000;

const FLUSH_INTERVAL_MS = 50;

export function appendCapped(
  lines: readonly string[],
  incoming: readonly string[],
  max: number = MAX_RUN_OUTPUT_LINES,
): string[] {
  if (incoming.length >= max) return incoming.slice(-max);
  const overflow = lines.length + incoming.length - max;
  return (overflow > 0 ? lines.slice(overflow) : lines).concat(incoming);
}

// Collects output lines per process and hands them over in one batch per interval.
export function createRunOutputBatcher(
  flush: (processId: string, lines: string[]) => void,
): (processId: string, line: string) => void {
  const pending = new Map<string, string[]>();
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flushAll = () => {
    timer = null;
    const batches = [...pending];
    pending.clear();
    for (const [processId, lines] of batches) flush(processId, lines);
  };

  return (processId, line) => {
    const lines = pending.get(processId);
    if (lines) lines.push(line);
    else pending.set(processId, [line]);
    timer ??= setTimeout(flushAll, FLUSH_INTERVAL_MS);
  };
}

/** Turns a process's terminal output into plain lines; an unfinished line waits for the rest. */
export function createRunLineSplitter() {
  const partial = new Map<string, string>();
  // A carriage return redraws the line (progress bars): only the text after the last one stays.
  const toLine = (raw: string) => {
    const text = stripAnsi(raw).replace(/\r+$/, "");
    return text.slice(text.lastIndexOf("\r") + 1);
  };
  return {
    push(processId: string, data: string): string[] {
      const parts = ((partial.get(processId) ?? "") + data).split("\n");
      partial.set(processId, parts.pop() ?? "");
      return parts.map(toLine);
    },
    flush(processId: string): string[] {
      const rest = partial.get(processId);
      partial.delete(processId);
      return rest ? [toLine(rest)] : [];
    },
  };
}
