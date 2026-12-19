import { Broadcast } from "@phosphor-icons/react";

import { isPathInside } from "@/features/ai/named-agents/folders";
import { Button } from "@/shared/components/ui/button";
import { useFileExplorerStore } from "@/shared/stores/fileExplorer";

import { LiveServerMenu } from "./LiveServerMenu";
import { useLiveServersStore } from "./store";

/** The project's running live servers on the editor's bottom line. */
export function LiveServerChips() {
  const servers = useLiveServersStore((state) => state.servers);
  const rootPath = useFileExplorerStore((state) => state.rootPath);
  const shown = servers.filter((server) => rootPath && isPathInside(rootPath, server.root));

  return shown.map((server) => (
    <LiveServerMenu
      key={server.root}
      server={server}
      trigger={
        <Button
          variant="ghost"
          size="sm"
          title={`Live server for ${server.root}`}
          className="shrink-0 gap-1.5 px-2 font-normal text-fg-muted"
        >
          <Broadcast
            size={14}
            aria-hidden="true"
            className={server.networkUrl ? "text-status-warning" : "text-status-success"}
          />
          Live :{server.port}
        </Button>
      }
    />
  ));
}
