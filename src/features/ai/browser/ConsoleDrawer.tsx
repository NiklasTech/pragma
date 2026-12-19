import { useEffect, useRef, useState } from "react";
import { Prohibit, X } from "@phosphor-icons/react";

import { IconButton } from "@/shared/components/ui/icon-button";
import { cn } from "@/shared/lib/utils";

import type { BrowserConsoleEntry } from "./console";

const LEVEL_CLASSES: Record<string, string> = {
  error: "text-status-error",
  network: "text-status-error",
  warn: "text-status-warning",
  debug: "text-fg-subtle",
};

/** Messages, errors and failed requests of the page, below it. */
export function ConsoleDrawer({
  entries,
  onClose,
}: {
  entries: BrowserConsoleEntry[];
  onClose: () => void;
}) {
  const [clearedAt, setClearedAt] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const shown = entries.filter((entry) => entry.time > clearedAt);

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [shown.length]);

  return (
    <section
      aria-label="Page console"
      className="flex h-2/5 max-h-72 min-h-24 shrink-0 flex-col border-t border-border-subtle bg-bg-root"
    >
      <div className="flex shrink-0 items-center gap-1 border-b border-border-subtle px-3 py-0.5">
        <span className="flex-1 text-ui-xs text-fg-muted">Console</span>
        <IconButton
          icon={Prohibit}
          size="sm"
          label="Clear console"
          disabled={shown.length === 0}
          onClick={() => setClearedAt(Date.now())}
        />
        <IconButton icon={X} size="sm" label="Close console" onClick={onClose} />
      </div>
      <div ref={listRef} className="min-h-0 flex-1 overflow-auto font-mono text-ui-xs">
        {shown.length === 0 && (
          <p className="px-3 py-2 font-sans text-fg-muted">
            No messages, errors or failed requests.
          </p>
        )}
        {shown.map((entry, index) => (
          <div
            key={`${entry.time}-${index}`}
            className={cn(
              "border-b border-border-subtle px-3 py-1 break-words whitespace-pre-wrap select-text",
              LEVEL_CLASSES[entry.level] ?? "text-fg-default",
            )}
          >
            {entry.text}
          </div>
        ))}
      </div>
    </section>
  );
}
