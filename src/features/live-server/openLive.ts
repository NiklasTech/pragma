import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";

import { openUrlInBrowser } from "@/features/ai/browser/open";
import { useBrowserHistoryStore } from "@/features/ai/browser/history";
import { errorText } from "@/shared/lib/errorText";
import { useFileExplorerStore } from "@/shared/stores/fileExplorer";
import { openPreviewPanel } from "@/shell/layout/previewPlacement";
import { resolveUiMode, useUiModeStore } from "@/shell/mode/store";

import { folderToServe, pageUrl } from "./pageUrl";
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
function showUrl(url: string): void {
  const rootPath = useFileExplorerStore.getState().rootPath;
  const mode = resolveUiMode(useUiModeStore.getState().uiMode, rootPath !== null);
  if (mode === "agents") {
    const opened = openUrlInBrowser(rootPath ?? "default", url, true);
    if (opened !== "full") return;
    toast.info("All panes are in use, so the page opens in the code view.");
    useUiModeStore.getState().setUiMode("editor");
  }
  useBrowserHistoryStore.getState().navigate(PREVIEW_LEAF, url);
  openPreviewPanel(null);
}

export async function openWithLiveServer(
  path: string,
  isDirectory: boolean,
  target: "pragma" | "browser" = "pragma",
): Promise<void> {
  try {
    const url = await servePage(path, isDirectory);
    if (target === "browser") await invoke("open_external_url", { url });
    else showUrl(url);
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
