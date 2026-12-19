import { isPathInside, normalizePath } from "@/features/ai/named-agents/folders";
import { serverOfUrl } from "@/features/live-server/pageUrl";
import { useLiveServersStore, type LiveServer } from "@/features/live-server/store";
import { useAIStore } from "@/shared/stores/ai";

import { currentUrl, useBrowserHistoryStore } from "../browser/history";
import { captureLayout, type PresetNode, type PresetPane } from "./layoutPresets";
import { paneTabRoot } from "./foreignPanes";
import { useAgentsPanesStore } from "./store";

function relativeTo(rootPath: string, path: string): string {
  return normalizePath(path).slice(normalizePath(rootPath).length).replace(/^\//, "");
}

/** A browser pane on the project's live server is kept as such, so it works on another port too. */
export function browserPane(
  url: string | null,
  rootPath: string,
  servers: readonly LiveServer[],
): PresetPane {
  const server = url ? serverOfUrl(servers, url) : null;
  if (url && server && isPathInside(rootPath, server.root)) {
    const folder = relativeTo(rootPath, server.root);
    const page = decodeURIComponent(new URL(url).pathname).replace(/^\/|\/$/g, "");
    return { type: "pane", start: "live", path: [folder, page].filter(Boolean).join("/") };
  }
  return url ? { type: "pane", start: "browser", url } : { type: "pane", start: "empty" };
}

/** The layout of an agents tab with what runs in it, pages and previews included. */
export function captureTab(tabId: string): PresetNode | null {
  const rootPath = paneTabRoot();
  const history = useBrowserHistoryStore.getState().byLeaf;
  const { servers } = useLiveServersStore.getState();
  return captureLayout(
    useAgentsPanesStore.getState().trees[tabId]?.root ?? null,
    useAIStore.getState().chatSessions,
    (leaf) => {
      if (leaf.browser) return browserPane(currentUrl(history[leaf.id]), rootPath, servers);
      if (!leaf.preview) return null;
      return isPathInside(rootPath, leaf.preview)
        ? { type: "pane", start: "preview", path: relativeTo(rootPath, leaf.preview) }
        : { type: "pane", start: "empty" };
    },
  );
}
