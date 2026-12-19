import type { ReactNode } from "react";

import { cn } from "@/shared/lib/utils";

/** One line across a view: an error, or how a statement went. */
export function Notice({
  tone = "info",
  children,
}: {
  tone?: "info" | "error";
  children: ReactNode;
}) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "shrink-0 border-b border-border-subtle px-3 py-2 font-mono text-ui-xs whitespace-pre-wrap select-text",
        tone === "error" ? "bg-status-error/10 text-status-error" : "text-fg-muted",
      )}
    >
      {children}
    </div>
  );
}
