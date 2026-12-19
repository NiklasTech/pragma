import { toast } from "sonner";

import { showAllRunning } from "@/features/ai/panes/foreignPanes";

/** Shows what runs in every repository in one tab and says when not everything fits. */
export function openAllRunning(): void {
  const { running, shown } = showAllRunning();
  if (running === 0) toast.info("No agent or terminal is running.");
  else if (shown < running) toast.info(`Showing ${shown} of ${running} running sessions.`);
}
