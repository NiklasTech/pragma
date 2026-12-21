import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";

import { openUrlInBrowser } from "@/features/ai/browser/open";
import { useBrowserHistoryStore } from "@/features/ai/browser/history";
import { errorText } from "@/shared/lib/errorText";
import { useFileExplorerStore } from "@/shared/stores/fileExplorer";
import { openPreviewPanel } from "@/shared/layout/previewPlacement";
import { resolveUiMode, useUiModeStore } from "@/shared/mode/store";

import { offerProjectServers } from "@/features/project-servers/offer";
import { needsOwnServer } from "@/features/project-servers/ownServer";
import { useProjectServers } from "@/features/project-servers/store";

import { folderToServe, isHtmlPath, pageUrl, parentOf } from "./pageUrl";
import { useLiveServersStore } from "./store";

/** The browser of the code view's preview panel. */
export const PREVIEW_LEAF = "live-preview";

/** Serves the file or folder, starting a server when none does yet, and returns its address. */
export async function servePage(
  path: string,
  isDirectory: boolean,
  projectRoot = useFileExplorerStore.getState().rootPath,
): Promise<string> {
  const { servers, start } = useLiveServersStore.getState();
  const root = folderToServe(path, isDirectory, servers, projectRoot);
  const server = servers.find((item) => item.root === root) ?? (await start(root));
  return pageUrl(server, path, isDirectory);
}

/** Shows an address where the user is: beside the agents, or in the code view's preview. */
export function showAddress(url: string): void {
  const rootPath = useFileExplorerStore.getState().rootPath;
  const mode = resolveUiMode(useUiModeStore.getState().uiMode, rootPath !== null);
  if (mode === "agents") {
    const opened = openUrlInBrowser(rootPath ?? "default", url, true);
    if (opened !== "full") return;
    toast.info("All panes are in use, so the page opens in the code view.");
    useUiModeStore.getState().setUiMode("editor");
  }
  useProjectServers.getState().show(null);
  useBrowserHistoryStore.getState().navigate(PREVIEW_LEAF, url);
  openPreviewPanel(null);
}

/** Whether the page needs the project's own server; one that cannot be read is left to the live server. */
async function pageNeedsServer(path: string): Promise<boolean> {
  try {
    const { content } = await invoke<{ content: string }>("read_text_file", { path });
    return needsOwnServer(content);
  } catch {
    return false;
  }
}

export async function openWithLiveServer(
  path: string,
  isDirectory: boolean,
  target: "pragma" | "browser" = "pragma",
): Promise<void> {
  try {
    if (!isDirectory && isHtmlPath(path) && (await pageNeedsServer(path))) {
      offerProjectServers({ folder: parentOf(path), page: path });
      return;
    }
    const url = await servePage(path, isDirectory);
    if (target === "browser") await invoke("open_external_url", { url });
    else showAddress(url);
  } catch (err) {
    toast.error(`Live server: ${errorText(err)}`);
  }
}

export async function stopLiveServer(root: string): Promise<void> {
  try {
    await useLiveServersStore.getState().stop(root);
  } catch (err) {
    toast.error(`Live server: ${errorText(err)}`);
  }
}
