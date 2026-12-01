import { Eye } from "@phosphor-icons/react";

import { Button } from "@/shared/components/ui/button";

import { findPreviewLeaf } from "../panes/operations";
import { paneTreeKey, selectRoot, useAgentsPanesStore } from "../panes/store";
import { openAgentPreview } from "./open";
import { useAgentPreviewStore } from "./store";

/** In an agent's pane header: the Markdown or HTML file it wrote last, to open as a preview. */
export function AgentPreviewButton({
  sessionId,
  rootPath,
}: {
  sessionId: string;
  rootPath: string;
}) {
  const path = useAgentPreviewStore((state) => state.lastFile[sessionId]);
  const shown = useAgentsPanesStore(
    (state) => findPreviewLeaf(selectRoot(state, paneTreeKey(rootPath)))?.preview,
  );
  if (!path || shown === path) return null;
  const name = path.split(/[\\/]/).pop() ?? path;
  return (
    <Button
      variant="ghost"
      size="xs"
      className="h-5 shrink-0 gap-1 px-1.5 font-mono text-ui-2xs text-fg-muted @max-[300px]/pane-header:hidden"
      title={`Preview ${path}`}
      onClick={(event) => {
        event.stopPropagation();
        useAgentPreviewStore.getState().undismiss(path);
        openAgentPreview(rootPath, path, true);
      }}
    >
      <Eye size={12} />
      {name}
    </Button>
  );
}
