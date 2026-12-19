import type { ReactElement } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowSquareOut, Copy, Stop } from "@phosphor-icons/react";
import { toast } from "sonner";

import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/components/ui/dropdown-menu";
import { copyToClipboard } from "@/shared/lib/clipboard";
import { errorText } from "@/shared/lib/errorText";
import { getWorkspaceName } from "@/shared/lib/workspaceName";

import { stopLiveServer } from "./openLive";
import { useLiveServersStore, type LiveServer } from "./store";

async function change(
  server: LiveServer,
  options: { network?: boolean; spa?: boolean },
): Promise<void> {
  try {
    await useLiveServersStore.getState().start(server.root, options);
  } catch (err) {
    toast.error(`Live server: ${errorText(err)}`);
  }
}

/** Address, settings and stop of a running live server. */
export function LiveServerMenu({
  server,
  pageUrl,
  trigger,
}: {
  server: LiveServer;
  /** The page to open in the browser; the start page when nothing is shown. */
  pageUrl?: string | null;
  trigger: ReactElement;
}) {
  const address = server.networkUrl ?? server.url;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={trigger} />
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="truncate" title={server.root}>
            Live server: {getWorkspaceName(server.root)} on port {server.port}
          </DropdownMenuLabel>
          <DropdownMenuItem
            onClick={() =>
              void invoke("open_external_url", { url: pageUrl ?? server.url }).catch(
                (err: unknown) => toast.error(errorText(err)),
              )
            }
          >
            <ArrowSquareOut size={14} />
            Open in system browser
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() =>
              void copyToClipboard(address).then(() => toast.success(`Copied ${address}`))
            }
          >
            <Copy size={14} />
            Copy address
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem
          checked={server.spa}
          closeOnClick={false}
          onCheckedChange={(spa) => void change(server, { spa })}
        >
          <span className="flex flex-col">
            Single-page app
            <span className="text-ui-xs text-fg-subtle">Unknown addresses show the start page</span>
          </span>
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem
          checked={server.networkUrl !== null}
          closeOnClick={false}
          onCheckedChange={(network) => void change(server, { network })}
        >
          <span className="flex flex-col">
            Open to the network
            <span className="text-ui-xs text-fg-subtle">
              Everyone in this network can read the folder; hidden files stay private
            </span>
          </span>
        </DropdownMenuCheckboxItem>
        {server.networkUrl && (
          <div className="flex flex-col items-center gap-1.5 px-2 py-2">
            {server.networkQr && (
              <img
                src={`data:image/svg+xml;utf8,${encodeURIComponent(server.networkQr)}`}
                alt={`QR code for ${server.networkUrl}`}
                className="size-40 rounded"
              />
            )}
            <span className="font-mono text-ui-xs text-fg-muted select-text">
              {server.networkUrl}
            </span>
          </div>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => void stopLiveServer(server.root)}>
          <Stop size={14} />
          Stop live server
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
