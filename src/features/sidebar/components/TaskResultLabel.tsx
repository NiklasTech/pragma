import { cn } from "@/shared/lib/utils";

import type { TaskResult } from "./processConfigs";

/** The outcome of a task's last run, e.g. "passed in 3.2s" or "failed with exit code 1". */
export function TaskResultLabel({ result }: { result: TaskResult }) {
  return (
    <span
      className={cn(
        "truncate text-ui-xs",
        result.outcome === "passed" && "text-status-success",
        result.outcome === "failed" && "text-status-error",
        result.outcome === "stopped" && "text-fg-muted",
      )}
    >
      {result.text}
    </span>
  );
}
