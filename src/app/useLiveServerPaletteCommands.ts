import { toast } from "sonner";

import { openWithLiveServer, stopLiveServer } from "@/features/live-server/openLive";
import { isHtmlPath } from "@/features/live-server/pageUrl";
import { useLiveServersStore, useLiveServerSync } from "@/features/live-server/store";
import { offerProjectServers } from "@/features/project-servers/offer";
import { useCommandPaletteStore, type CommandPaletteItem } from "@/shared/stores/commandPalette";
import { useEditorStore } from "@/shared/stores/editor";
import { useFileExplorerStore } from "@/shared/stores/fileExplorer";

import { useRegisterPaletteCommands } from "./useRegisterPaletteCommands";

/** The active page, else the project folder. */
function open(target: "pragma" | "browser"): void {
  const { tabs, activeTabId } = useEditorStore.getState();
  const tab = tabs.find((item) => item.id === activeTabId);
  if (tab?.kind === "file" && isHtmlPath(tab.path)) {
    void openWithLiveServer(tab.path, false, target);
    return;
  }
  const { rootPath } = useFileExplorerStore.getState();
  if (rootPath) void openWithLiveServer(rootPath, true, target);
  else toast.info("Open a folder or an HTML file first.");
}

function pickServerToStop(): void {
  const { servers } = useLiveServersStore.getState();
  if (servers.length === 1) {
    void stopLiveServer(servers[0].root);
    return;
  }
  useCommandPaletteStore.getState().openPicker({
    placeholder: "Stop live server...",
    emptyText: "No live server is running.",
    items: servers.map((server) => ({
      id: server.root,
      label: server.root,
      detail: `Port ${server.port}`,
    })),
    onSelect: (item) => void stopLiveServer(item.id),
  });
}

function offerServers(): void {
  const { rootPath } = useFileExplorerStore.getState();
  if (rootPath) offerProjectServers({ folder: rootPath, page: null });
  else toast.info("Open a folder first.");
}

const LIVE_SERVER_COMMANDS: CommandPaletteItem[] = [
  {
    id: "run.projectServers",
    label: "Run: Start the Project and Open It",
    category: "Run",
    keywords: ["dev", "server", "frontend", "backend", "start", "web", "preview"],
    action: offerServers,
  },
  {
    id: "liveServer.open",
    label: "Live Server: Open Page",
    category: "Run",
    keywords: ["live", "server", "preview", "html", "web"],
    action: () => open("pragma"),
  },
  {
    id: "liveServer.openInBrowser",
    label: "Live Server: Open in System Browser",
    category: "Run",
    keywords: ["live", "server", "browser", "html", "web"],
    action: () => open("browser"),
  },
  {
    id: "liveServer.stop",
    label: "Live Server: Stop",
    category: "Run",
    keywords: ["live", "server", "stop"],
    action: pickServerToStop,
  },
];

export function useLiveServerPaletteCommands(): void {
  useLiveServerSync();
  useRegisterPaletteCommands(LIVE_SERVER_COMMANDS);
}
