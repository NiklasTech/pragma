import { Fragment, useMemo } from "react";
import { Gear, ListBullets, Plus } from "@phosphor-icons/react";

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
import { useUiMode } from "@/shared/mode";

import { useAgentSheetStore } from "@/features/ai/store/agentSheetStore";
import { useShellCliPolling } from "@/features/ai/terminal/shellClis";
import { busyElsewhere, railGroups, type RailEntry } from "@/features/ai/panes/railEntries";
import { SessionMark, useSessionIdentity } from "@/features/ai/sessions/SessionMark";
import { focusAttentionSession } from "@/features/ai/notifications/focusSession";
import { openSettings } from "@/features/settings/openSettings";
import { RepositoryColorDot } from "@/shared/components/RepositoryColorDot";
import { useFolderLabel } from "@/shared/stores/folderStates";
import { primaryFolder, type Space } from "@/shared/stores/spaces/model";

import { RailViews } from "./RailViews";

function RailDivider() {
  return <span aria-hidden="true" className="my-0.5 h-px w-4.5 shrink-0 bg-border" />;
}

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

/** The agents of another project that run or wait, under the project's color. */
function ElsewhereGroup({ space, sessionIds }: { space: Space; sessionIds: string[] }) {
  const path = primaryFolder(space);
  const { name, detail } = useFolderLabel(path);
  const label = detail ? `${name}, ${detail}` : name;
  return (
    <div
      role="group"
      aria-label={`Agents in ${label}`}
      className="flex flex-col items-center gap-1"
    >
      <span title={label} className="flex h-3 items-center">
        <RepositoryColorDot path={path} />
      </span>
      {sessionIds.map((sessionId) => (
        <ElsewhereCell key={sessionId} sessionId={sessionId} project={label} />
      ))}
    </div>
  );
}

function ElsewhereCell({ sessionId, project }: { sessionId: string; project: string }) {
  const identity = useSessionIdentity(sessionId);
  const state = useAgentStatesStore(selectAgentState(sessionId));
  if (!identity.session) return null;
  const label = [identity.title, AGENT_STATE_LABELS[state].toLowerCase(), project];
  return (
    <Button
      variant="ghost"
      aria-label={label.join(", ")}
      title={label.join(" · ")}
      onClick={() => focusAttentionSession(sessionId)}
      className="size-8 shrink-0 p-0"
    >
      <SessionMark identity={identity} state={state} surface="chrome" />
    </Button>
  );
}

/// The views of the project, then one cell per agent pane, the active tab first, then the agents
/// that run in other projects; a click shows the pane.
export function AgentRail() {
  const space = useOpenRepositoriesStore(
    (state) => state.spaces.find((candidate) => candidate.id === state.activeSpaceId) ?? null,
  );
  const trees = useAgentsPanesStore((state) => state.trees);
  const sheetOpen = useAgentSheetStore((state) => state.open);
  const setSheetOpen = useAgentSheetStore((state) => state.setOpen);
  const openOverlay = useOverlayStore((state) => state.open);
  const newShortcut = useSettingsStore((state) => state.shortcuts["session.quickStart"]);
  const settingsShortcut = useSettingsStore((state) => state.shortcuts["view.openSettings"]);
  const inAgents = useUiMode() === "agents";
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
  const spaces = useOpenRepositoriesStore((state) => state.spaces);
  const agentStates = useAgentStatesStore((state) => state.entries);
  const elsewhere = useMemo(
    () => busyElsewhere(spaces, space?.id ?? null, trees, (id) => agentStates[id]?.state ?? "idle"),
    [spaces, space?.id, trees, agentStates],
  );
  const focusedLeafId = space ? (trees[space.activeTabId]?.focusedLeafId ?? null) : null;

  return (
    <nav
      aria-label="Views and agents"
      // Above the drawers, so they slide out from behind the rail.
      className="relative z-50 flex w-11 shrink-0 flex-col items-center gap-1.5 bg-bg-chrome pb-1.5"
    >
      <RenameSessionDialog />
      <RailViews />
      {(groups.length > 0 || elsewhere.length > 0) && <RailDivider />}
      <div className="flex min-h-0 flex-1 flex-col items-center gap-1.5 overflow-x-hidden overflow-y-auto [scrollbar-width:none]">
        {space &&
          groups.map((group, index) => (
            <Fragment key={group.tabId}>
              {index > 0 && <RailDivider />}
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
        {groups.length > 0 && elsewhere.length > 0 && <RailDivider />}
        {elsewhere.map((group) => (
          <ElsewhereGroup key={group.space.id} {...group} />
        ))}
      </div>
      <div className="flex shrink-0 flex-col items-center gap-0.5">
        <IconButton
          icon={ListBullets}
          label={sheetOpen ? "Hide agent list" : "Agent list"}
          side="right"
          aria-pressed={sheetOpen}
          data-drawer-toggle
          className={cn("size-8", sheetOpen && "bg-bg-active text-fg-default")}
          onClick={() => setSheetOpen(!sheetOpen)}
        />
        <IconButton
          icon={Plus}
          label="New task"
          side="right"
          className="size-8"
          shortcut={newShortcut ? formatShortcut(newShortcut, getIsMac()) : undefined}
          onClick={() => openOverlay("quickStart")}
        />
        <IconButton
          icon={Gear}
          label="Settings"
          side="right"
          className="size-8"
          shortcut={settingsShortcut ? formatShortcut(settingsShortcut, getIsMac()) : undefined}
          onClick={() => openSettings()}
        />
      </div>
    </nav>
  );
}
