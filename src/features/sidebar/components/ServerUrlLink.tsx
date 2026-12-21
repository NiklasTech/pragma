import { invoke } from "@tauri-apps/api/core";
import { ArrowSquareOut, Globe } from "@phosphor-icons/react";

import { Button } from "@/shared/components/ui/button";
import { serverUrlLabel } from "@/shared/stores/serverUrl";
import { useUiModeStore } from "@/shared/mode";
import { openUrlInBrowser } from "@/features/ai/browser/open";
import { showAddress } from "@/features/live-server/openLive";

/** A running server's address: opens in Pragma's browser pane, or in the system browser. */
export function ServerUrlLink({ url, rootPath }: { url: string; rootPath: string }) {
  const openExternal = () => void invoke("open_external_url", { url });
  const openInPragma = () => {
    if (useUiModeStore.getState().uiMode === "editor") {
      showAddress(url);
      return;
    }
    // The agents tab first: the browser pane belongs to the grid of the tab in front.
    useUiModeStore.getState().setUiMode("agents");
    if (openUrlInBrowser(rootPath, url, true) === "full") openExternal();
  };

  return (
    <div className="flex min-w-0 items-center gap-0.5">
      <Button
        variant="ghost"
        size="xs"
        onClick={openInPragma}
        title={`Open ${url} in Pragma's browser`}
        className="h-5 min-w-0 gap-1 px-1 font-mono text-ui-xs text-primary"
      >
        <Globe size={12} className="shrink-0" />
        <span className="truncate">{serverUrlLabel(url)}</span>
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Open in system browser"
        onClick={openExternal}
        title="Open in system browser"
        className="text-fg-muted"
      >
        <ArrowSquareOut size={12} />
      </Button>
    </div>
  );
}
