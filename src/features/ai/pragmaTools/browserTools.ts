import {
  readBooleanInput,
  readStringInput,
  resolveWorkspacePath,
} from "@/features/agent/toolInput";
import { isPathInside } from "@/features/ai/named-agents/folders";
import { servePage } from "@/features/live-server/openLive";
import { isHtmlPath } from "@/features/live-server/pageUrl";

import { requestFrameAction, type BrowserAction } from "../browser/actions";
import { currentBrowserPage, runOpenBrowserTool } from "../browser/agentTool";
import { requestFrameConsole } from "../browser/console";
import { loadedBrowserFrame } from "../browser/frames";
import { useBrowserHistoryStore } from "../browser/history";
import type { PragmaToolContext, PragmaToolHandler } from "./types";

const NAVIGATIONS = ["back", "forward", "reload"] as const;

async function onPage(action: BrowserAction, args: Record<string, unknown> = {}): Promise<string> {
  const page = currentBrowserPage();
  const { frame } = await loadedBrowserFrame(page.leafId);
  return requestFrameAction(frame, action, args);
}

function target(args: unknown): { selector: string; text: string } {
  const selector = readStringInput(args, "selector").trim();
  const text = readStringInput(args, "text").trim();
  if (!selector && !text) throw new Error("Give a selector or the text of the element.");
  return { selector, text };
}

async function navigate(args: unknown): Promise<string> {
  const action = readStringInput(args, "action");
  if (!action) return runOpenBrowserTool(args);
  if (!(NAVIGATIONS as readonly string[]).includes(action)) {
    throw new Error(`action must be one of ${NAVIGATIONS.join(", ")}`);
  }
  const page = currentBrowserPage();
  const history = useBrowserHistoryStore.getState();
  if (action === "back") history.back(page.leafId);
  else if (action === "forward") history.forward(page.leafId);
  else history.reload(page.leafId);
  return `Went ${action === "reload" ? "and reloaded" : action} in the browser pane.`;
}

async function network(): Promise<string> {
  const page = currentBrowserPage();
  const { frame } = await loadedBrowserFrame(page.leafId);
  const snapshot = await requestFrameConsole(frame);
  const failed = snapshot.entries.filter((entry) => entry.level === "network");
  if (failed.length === 0) return `No failed requests since ${snapshot.url} loaded.`;
  return [`Failed requests of ${snapshot.url}:`, ...failed.map((entry) => entry.text)].join("\n");
}

/** How long a page gets to run its scripts before its errors are read. */
const SETTLE_MS = 500;

async function openLive(args: unknown, context: PragmaToolContext): Promise<string> {
  const given = readStringInput(args, "path").trim();
  const path = given ? resolveWorkspacePath(context.cwd, given) : context.cwd;
  if (!isPathInside(context.cwd, path) && !isPathInside(context.rootPath, path)) {
    throw new Error("path must be inside the project");
  }
  const url = await servePage(path, !isHtmlPath(path), context.cwd);
  const opened = runOpenBrowserTool({ url });
  const page = currentBrowserPage();
  const { frame } = await loadedBrowserFrame(page.leafId);
  await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
  const { entries } = await requestFrameConsole(frame);
  const errors = entries.filter((entry) => entry.level === "error" || entry.level === "network");
  if (errors.length === 0) return `${opened} No errors while loading.`;
  return [`${opened} Errors while loading:`, ...errors.map((entry) => entry.text)].join("\n");
}

export const BROWSER_TOOLS: Record<string, PragmaToolHandler> = {
  browser_navigate: navigate,
  live_server_open: openLive,
  browser_read: () => onPage("read"),
  browser_click: async (args) => onPage("click", target(args)),
  browser_type: async (args) => {
    const value = readStringInput(args, "value");
    return onPage("type", { ...target(args), value, submit: readBooleanInput(args, "submit") });
  },
  browser_network: network,
};
