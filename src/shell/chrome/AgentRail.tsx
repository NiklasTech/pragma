import { Fragment, useMemo } from "react";
import { Folder, ListBullets, Plus } from "@phosphor-icons/react";

import { revealPane } from "@/features/ai/panes/paneCommands";
import { useAgentMenu } from "@/features/ai/panes/useAgentMenu";
import { RenameSessionDialog } from "@/features/ai/sessions/RenameSessionDialog";
import { ActionContextMenu } from "@/shared/components/ui/action-menu";
import { useAgentsPanesStore } from "@/features/ai/panes/store";
import { selectAgentState, useAgentStatesStore } from "@/features/ai/state/agentStates";
import { isShellSession } from "@/features/ai/terminal/shell";
import { Button } from "@/shared/components/ui/button";
import { IconButton } from "@/shared/components/ui/icon-button";
import { AGENT_STATE_LABELS } from "@/shared/components/ui/status-dot";
import { formatShortcut, getIsMac } from "@/shared/lib/shortcuts";
import { cn } from "@/shared/lib/utils";
import { useAIStore } from "@/shared/stores/ai";
import { useOpenRepositoriesStore } from "@/shared/stores/openRepositories";
import { useOverlayStore } from "@/shared/stores/overlays";
import { useSettingsStore } from "@/shared/stores/settings";
import { useLayoutStore } from "@/shared/layout/store";
import { useUiMode } from "@/shared/mode";

import { useAgentFilesStore, useAgentSheetStore } from "@/features/ai/store/agentSheetStore";
import { useShellCliPolling } from "@/features/ai/terminal/shellClis";
import { railGroups, type RailEntry } from "@/features/ai/panes/railEntries";
import { SessionMark, useSessionIdentity } from "@/features/ai/sessions/SessionMark";

interface RailCellProps {
  entry: RailEntry;
  spaceId: string;
  focused: boolean;
  dim: boolean;
}

function RailCell({ entry, spaceId, focused, dim }: RailCellProps) {
  const identity = useSessionIdentity(entry.sessionId);
  const state = useAgentStatesStore(selectAgentState(entry.sessionId));
  const menu = useAgentMenu(entry.sessionId);
  const { session, name, title } = identity;
  if (!session) return null;

  const stateLabel = AGENT_STATE_LABELS[state].toLowerCase();
  const parts = title === name ? [name] : [title, name];

  return (
    <ActionContextMenu menu={menu}>
      <Button
        variant="ghost"
        aria-label={[...parts, stateLabel, `tab ${entry.tabNumber}`].join(", ")}
        aria-current={focused || undefined}
        title={[...parts, stateLabel].join(" · ")}
        onClick={() => revealPane(spaceId, entry.tabId, entry.leafId)}
        className={cn(
          "size-8 shrink-0 p-0 animate-in duration-200 zoom-in-75 fade-in-0 motion-reduce:animate-none",
          focused && "bg-bg-active ring-1 ring-fg-default/15 ring-inset",
          dim && "opacity-55 hover:opacity-100",
        )}
      >
        <SessionMark identity={identity} state={state} surface="chrome" />
      </Button>
    </ActionContextMenu>
  );
}

/// One cell per agent pane of the space, the active tab first; a click shows that pane.
export function AgentRail() {
  const space = useOpenRepositoriesStore(
    (state) => state.spaces.find((candidate) => candidate.id === state.activeSpaceId) ?? null,
  );
  const trees = useAgentsPanesStore((state) => state.trees);
  const sheetOpen = useAgentSheetStore((state) => state.open);
  const setSheetOpen = useAgentSheetStore((state) => state.setOpen);
  const openOverlay = useOverlayStore((state) => state.open);
  const newShortcut = useSettingsStore((state) => state.shortcuts["session.quickStart"]);
  const inAgents = useUiMode() === "agents";
  const sidebarCollapsed = useLayoutStore((state) => state.sidebar.collapsed);
  const setSidebarCollapsed = useLayoutStore((state) => state.setSidebarCollapsed);
  const agentFilesOpen = useAgentFilesStore((state) => state.open);
  const setAgentFilesOpen = useAgentFilesStore((state) => state.setOpen);
  // Over the agents the files and changes open as a drawer of their own, so the agents stay in view.
  const filesOpen = inAgents ? agentFilesOpen : !sidebarCollapsed;
  const toggleFiles = () => {
    if (inAgents) setAgentFilesOpen(!agentFilesOpen);
    else setSidebarCollapsed(filesOpen);
  };
  const groups = useMemo(() => (space ? railGroups(space, trees) : []), [space, trees]);
  const chatSessions = useAIStore((state) => state.chatSessions);
  const shellSessionIds = useMemo(() => {
    const shells = new Set(
      chatSessions.filter((session) => isShellSession(session)).map((session) => session.id),
    );
    return groups.flatMap((group) =>
      group.entries.flatMap((entry) => (shells.has(entry.sessionId) ? [entry.sessionId] : [])),
    );
  }, [chatSessions, groups]);
  useShellCliPolling(shellSessionIds);
  const focusedLeafId = space ? (trees[space.activeTabId]?.focusedLeafId ?? null) : null;

  return (
    <nav aria-label="Agents" className="flex w-11 shrink-0 flex-col items-center gap-1.5 pb-1.5">
      <RenameSessionDialog />
      <div className="flex min-h-0 flex-1 flex-col items-center gap-1.5 overflow-x-hidden overflow-y-auto [scrollbar-width:none]">
        {space &&
          groups.map((group, index) => (
            <Fragment key={group.tabId}>
              {index > 0 && (
                <span aria-hidden="true" className="my-0.5 h-px w-4.5 shrink-0 bg-border" />
              )}
              {group.entries.map((entry) => (
                <RailCell
                  key={entry.leafId}
                  entry={entry}
                  spaceId={space.id}
                  focused={inAgents && group.active && entry.leafId === focusedLeafId}
                  dim={!inAgents || !group.active}
                />
              ))}
              {(!inAgents || !group.active) && (
                <span aria-hidden="true" className="font-mono text-ui-3xs text-fg-subtle">
                  {group.tabNumber}
                </span>
              )}
            </Fragment>
          ))}
      </div>
      <IconButton
        icon={ListBullets}
        label={sheetOpen ? "Hide agents" : "Show agents"}
        aria-pressed={sheetOpen}
        data-drawer-toggle
        onClick={() => setSheetOpen(!sheetOpen)}
      />
      <IconButton
        icon={Folder}
        label={filesOpen ? "Hide files" : "Show files"}
        aria-pressed={filesOpen}
        data-drawer-toggle
        onClick={toggleFiles}
      />
      <IconButton
        icon={Plus}
        label="New task"
        shortcut={newShortcut ? formatShortcut(newShortcut, getIsMac()) : undefined}
        onClick={() => openOverlay("quickStart")}
      />
    </nav>
  );
}
