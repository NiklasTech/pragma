import type { ReactNode } from "react";
import { Broadcast, Browser, Eye, Square, TerminalWindow, type Icon } from "@phosphor-icons/react";

import { AgentMark } from "@/shared/components/ui/agent-mark";
import { getWorkspaceName } from "@/shared/lib/workspaceName";
import type { CLIManifest } from "@/shared/stores/ai";

import type { PresetPane } from "../layoutPresets";

const ICONS: Record<Exclude<PresetPane["start"], "cli">, Icon> = {
  shell: TerminalWindow,
  live: Broadcast,
  preview: Eye,
  browser: Browser,
  empty: Square,
};

export const START_NAMES: Record<Exclude<PresetPane["start"], "cli">, string> = {
  shell: "Terminal",
  live: "Live server",
  preview: "File preview",
  browser: "Browser",
  empty: "Empty pane",
};

export function PaneIcon({
  pane,
  manifests,
}: {
  pane: PresetPane;
  manifests: readonly CLIManifest[];
}): ReactNode {
  if (pane.start === "cli") {
    const name = manifests.find((item) => item.id === pane.cliProviderId)?.name;
    return <AgentMark agentId={pane.cliProviderId} name={name ?? pane.cliProviderId} />;
  }
  const PaneStartIcon = ICONS[pane.start];
  return <PaneStartIcon size={16} aria-hidden="true" className="text-fg-muted" />;
}

/** What a pane starts in words: its title, and a line with the details that differ. */
export function paneWords(
  pane: PresetPane,
  manifests: readonly CLIManifest[],
): { title: string; detail: string } {
  const kind =
    pane.start === "cli"
      ? (manifests.find((item) => item.id === pane.cliProviderId)?.name ?? pane.cliProviderId)
      : START_NAMES[pane.start];
  const title = ("name" in pane && pane.name) || kind;
  const details = [
    title === kind ? "" : kind,
    pane.start === "shell" ? pane.command : "",
    pane.start === "cli" && pane.view === "chat" ? "Pragma chat" : "",
    pane.start === "live" ? pane.path || "project folder" : "",
    pane.start === "preview" ? pane.path || "no file yet" : "",
    pane.start === "browser" ? pane.url : "",
    "rootPath" in pane && pane.rootPath ? `in ${getWorkspaceName(pane.rootPath)}` : "",
  ];
  return { title, detail: details.filter(Boolean).join(" · ") };
}
