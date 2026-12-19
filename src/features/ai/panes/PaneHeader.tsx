"use client";

import { useState } from "react";
import {
  ArrowsInSimple,
  ArrowsOutSimple,
  Browser,
  ChatCircle,
  DotsThree,
  Eye,
  PencilSimple,
  Plus,
  Robot,
  SquareSplitHorizontal,
  SquareSplitVertical,
  Stop,
  TerminalWindow,
  X,
} from "@phosphor-icons/react";

import { AgentMark } from "@/shared/components/ui/agent-mark";
import { Button } from "@/shared/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/components/ui/dropdown-menu";
import { ICON_SIZE, IconButton } from "@/shared/components/ui/icon-button";
import { ActionContextMenu } from "@/shared/components/ui/action-menu";
import { InputDialog } from "@/shared/components/ui/input-dialog";
import { AGENT_STATE_LABELS, type AgentState } from "@/shared/components/ui/status-dot";
import { cn } from "@/shared/lib/utils";
import { useAIStore, type ChatSession, type CLIManifest } from "@/shared/stores/ai";
import { sessionAccountLabel, useCliAccountsStore } from "@/shared/stores/ai/cliAccounts";
import { useFileExplorerStore } from "@/shared/stores/fileExplorer";
import { useSettingsStore } from "@/shared/stores/settings";
import type { AgentStatus } from "@/features/agent/store";

import { OpenInBrowserButton } from "../browser/OpenInBrowserButton";
import { CiBadge } from "../ci/CiBadge";
import { CompactSessionMenuItem } from "../compaction/CompactSessionMenuItem";
import { ExportSessionMenu } from "../export/ExportSessionMenu";
import { ComposerMicButton } from "../components/ComposerMicButton";
import { selectAgentState, useAgentStatesStore } from "../state/agentStates";
import { useForegroundCli } from "../terminal/foregroundCli";
import { isShellSession, SHELL_TITLE } from "../terminal/shell";
import { isGeneratedTerminalTitle } from "../terminal/title";
import { useTerminalActivity } from "../terminal/useTerminalActivity";
import { useTerminalDictation } from "../terminal/useTerminalDictation";
import { useTerminalStatus } from "../terminal/useTerminalStatus";
import { SharersBadge } from "../sessions/SharersBadge";
import { PaneUsageMeter } from "../subscription/PaneUsageMeter";
import { sessionCliProvider } from "../subscription/summary";
import { SessionUsageBadge } from "../usage/SessionUsageBadge";
import { useNewSessionActions, type NewSessionActions } from "../threads/useNewSessionActions";
import { useSessionEnvironment } from "../worktree/useSessionEnvironment";
import { MAX_PANES_TITLE, type Leaf } from "./operations";
import { PaneRepositoryLabel } from "./PaneRepositoryLabel";
import { usePaneHeaderDrag } from "./paneDrag";
import { useAgentMenu } from "./useAgentMenu";
import { AgentPreviewButton } from "../preview/AgentPreviewButton";
import { agentPaneState, terminalPaneLabel, terminalPaneState } from "./paneState";
import type { SplitDirection } from "./split";
import type { PaneDropZone } from "./dropZone";

const STATE_WORD_CLASSES: Record<AgentState, string> = {
  "needs-you": "font-semibold text-state-needs-you",
  working: "text-state-working",
  done: "text-state-done",
  idle: "text-fg-subtle",
};

// Details stay out of sight until the pane is focused, hovered or reached by keyboard.
const QUIET =
  "transition-opacity duration-(--motion-base) ease-(--motion-ease-out) group-hover/pane:opacity-100 group-focus-within/pane:opacity-100";

function PaneMark({
  leaf,
  session,
  manifest,
  shell,
}: {
  leaf: Leaf;
  session: ChatSession | undefined;
  manifest: CLIManifest | undefined;
  shell: boolean;
}) {
  const icon = "shrink-0 text-fg-muted";
  if (leaf.browser) return <Browser size={ICON_SIZE.sm} className={icon} aria-hidden="true" />;
  if (leaf.preview) return <Eye size={ICON_SIZE.sm} className={icon} aria-hidden="true" />;
  if (!session) return null;
  if (shell && !manifest) {
    return <TerminalWindow size={ICON_SIZE.sm} className={icon} aria-hidden="true" />;
  }
  if (session.cliProviderId) {
    return (
      <AgentMark
        agentId={manifest?.id ?? session.cliProviderId}
        name={manifest?.name ?? "Terminal"}
      />
    );
  }
  if (session.kind === "ask") {
    return <ChatCircle size={ICON_SIZE.sm} className={icon} aria-hidden="true" />;
  }
  return <Robot size={ICON_SIZE.sm} className={icon} aria-hidden="true" />;
}

function paneTitle(
  leaf: Leaf,
  session: ChatSession | undefined,
  manifest: CLIManifest | undefined,
  shell: boolean,
): string {
  if (leaf.browser) return "Browser";
  if (leaf.preview) return `Preview: ${leaf.preview.split(/[\\/]/).pop() ?? leaf.preview}`;
  if (!session) return "Empty pane";
  // A renamed shell keeps its name; otherwise it is named after the CLI running in it.
  if (shell) return session.title !== SHELL_TITLE ? session.title : (manifest?.name ?? SHELL_TITLE);
  if (session.kind === "terminal") {
    const name = manifest?.name ?? "Terminal";
    return isGeneratedTerminalTitle(session.title, name) ? name : session.title;
  }
  return session.title;
}

function startLike(
  session: ChatSession,
  manifest: CLIManifest | undefined,
  actions: NewSessionActions,
): void {
  if (isShellSession(session)) void actions.startShell();
  else if (session.kind === "terminal" && manifest)
    void actions.startTerminal(manifest, { accountDir: session.cliAccountDir });
  else if (session.agentEngine?.kind === "cli" && manifest)
    void actions.startConversation(manifest, { accountDir: session.cliAccountDir });
  else if (session.kind === "ask") void actions.startAsk();
  else void actions.startAgentCheckout();
}

function TerminalMic({ sessionId }: { sessionId: string }) {
  const { available, metered, dictation } = useTerminalDictation(sessionId);
  if (!available) return null;
  return (
    <ComposerMicButton
      recording={dictation.recording}
      disabled={dictation.busy}
      onClick={dictation.toggle}
      subscribeLevel={metered ? dictation.subscribeLevel : undefined}
    />
  );
}

interface PaneHeaderProps {
  leaf: Leaf;
  focused: boolean;
  status: AgentStatus;
  atCap: boolean;
  maximized: boolean;
  hasOtherPanes: boolean;
  onClose: () => void;
  onCloseTerminal: (stop: boolean) => void;
  onCloseOthers: () => void;
  onToggleMaximize: () => void;
  onSplit: (direction: SplitDirection) => void;
  onDropOn: (targetLeafId: string, zone: PaneDropZone) => void;
}

/** The pane's title line: state, agent and title; branch and actions show on focus or hover. */
export function PaneHeader({
  leaf,
  focused,
  status,
  atCap,
  maximized,
  hasOtherPanes,
  onClose,
  onCloseTerminal,
  onCloseOthers,
  onToggleMaximize,
  onSplit,
  onDropOn,
}: PaneHeaderProps) {
  const rootPath = useFileExplorerStore((state) => state.rootPath);
  const session = useAIStore((state) =>
    leaf.sessionId ? state.chatSessions.find((item) => item.id === leaf.sessionId) : undefined,
  );
  const manifest = useAIStore((state) =>
    session?.cliProviderId
      ? state.cliManifests.find((item) => item.id === session.cliProviderId)
      : undefined,
  );
  const renameChatSession = useAIStore((state) => state.renameChatSession);
  const accounts = useCliAccountsStore((state) => state.accounts);
  const accountNames = useSettingsStore((state) => state.ai.cliAccounts.names);
  const sessionRoot = session?.rootPath ?? rootPath;
  const foreign = sessionRoot !== rootPath;
  const actions = useNewSessionActions(sessionRoot, undefined, rootPath);
  const drag = usePaneHeaderDrag(leaf.id, onDropOn);
  const [renaming, setRenaming] = useState(false);
  const menu = useAgentMenu(leaf.browser ? "" : (leaf.sessionId ?? ""), {
    splitRight: () => onSplit("horizontal"),
    zoom: onToggleMaximize,
    zoomed: maximized,
    closeKeepRunning: () => onCloseTerminal(false),
    stopAndClose: () => onCloseTerminal(true),
    close: onClose,
  });

  const terminal = session?.kind === "terminal" ? session : null;
  const terminalStatus = useTerminalStatus(terminal?.id ?? null);
  const terminalActive = useTerminalActivity(terminal?.id ?? null);
  const runningTerminal = terminal !== null && terminalStatus.status === "running";
  const shell = terminal !== null && isShellSession(terminal);
  const shellCli = useForegroundCli(terminal?.id ?? "", shell && runningTerminal);
  const shownManifest = shell ? (shellCli ?? undefined) : manifest;
  const terminalLook = { ...terminalStatus, active: terminalActive };
  const sharedState = useAgentStatesStore(selectAgentState(session?.id));
  // A shell that ended has nothing to answer, whatever code its last command left.
  const shellEnded = shell && terminalStatus.status !== "running";
  const ownState = !terminal
    ? agentPaneState(status)
    : shellEnded
      ? "idle"
      : terminalPaneState(terminalLook);
  // The shared model knows about questions the pane cannot see, such as a CLI hook asking.
  const asked = sharedState === "needs-you" && ownState !== "needs-you";
  const state = asked ? sharedState : ownState;
  // A plain shell shows no state until a CLI runs in it or it ends.
  const showState = !shell || shellCli !== null || shellEnded || state === "needs-you";
  const stateLabel =
    terminal && !asked ? terminalPaneLabel(terminalLook) : AGENT_STATE_LABELS[state];

  const environment = useSessionEnvironment(session);
  const worktree = environment?.kind === "worktree" ? environment : undefined;
  const branch = worktree?.branch ?? null;
  const title = paneTitle(leaf, session, shownManifest, shell);
  const account =
    session && sessionCliProvider(session) && !shell
      ? sessionAccountLabel(accounts, accountNames, manifest?.id, session.cliAccountDir)
      : null;
  const maximizeLabel = maximized ? "Restore" : "Zoom";
  const newLabel = shell
    ? "New shell"
    : terminal && manifest
      ? `New ${manifest.name}`
      : "New session";
  const canStartLike = session !== undefined && rootPath !== null;
  const shown = focused ? "opacity-100" : "opacity-0";

  return (
    <>
      <ActionContextMenu menu={menu}>
        <div
          className="@container/pane-header flex h-8.5 shrink-0 cursor-grab touch-none items-center gap-2 pr-1 pl-3 select-none active:cursor-grabbing"
          onDoubleClick={(event) => {
            const target = event.target;
            if (!(target instanceof Element) || !event.currentTarget.contains(target)) return;
            if (target.closest("[data-pane-actions]")) return;
            onToggleMaximize();
          }}
          {...drag}
        >
          <PaneMark leaf={leaf} session={session} manifest={shownManifest} shell={shell} />
          <span
            className={cn(
              "min-w-0 shrink truncate font-mono text-ui-xs transition-colors duration-(--motion-base)",
              focused || state === "needs-you" ? "text-fg-default" : "text-fg-muted",
            )}
            title={title}
          >
            {title}
          </span>
          {account && (
            <span
              className="max-w-40 min-w-0 shrink-[3] truncate font-mono text-ui-2xs text-fg-subtle @max-[260px]/pane-header:hidden"
              title={`Account: ${account}`}
            >
              {account}
            </span>
          )}
          {!leaf.browser && session && showState && state !== "idle" && (
            <span
              className={cn(
                "shrink-0 font-mono text-ui-2xs whitespace-nowrap @max-[300px]/pane-header:hidden",
                STATE_WORD_CLASSES[state],
              )}
            >
              {stateLabel.toLowerCase()}
            </span>
          )}
          {session && rootPath && <AgentPreviewButton sessionId={session.id} rootPath={rootPath} />}
          <CiBadge environmentId={worktree?.id} className="@max-[340px]/pane-header:hidden" />
          <PaneUsageMeter
            session={shell ? undefined : session}
            className="@max-[300px]/pane-header:hidden"
          />

          <span className={cn("flex min-w-0 shrink-[2] items-center gap-2", QUIET, shown)}>
            {branch && (
              <span
                className="flex min-w-0 items-center gap-1 font-mono text-ui-2xs text-fg-subtle @max-[360px]/pane-header:hidden"
                title={worktree ? `${branch} ${worktree.path}` : branch}
              >
                <span className="truncate">{branch}</span>
                <SharersBadge environmentId={worktree?.id} />
              </span>
            )}
            {!foreign && <PaneRepositoryLabel rootPath={sessionRoot} />}
          </span>
          {foreign && <PaneRepositoryLabel rootPath={sessionRoot} />}

          <span className="flex-1" />

          <div
            className={cn("flex shrink-0 items-center gap-0.5", QUIET, shown)}
            data-pane-actions=""
          >
            <SessionUsageBadge usage={session?.usage} className="@max-[300px]/pane-header:hidden" />
            {terminal && focused && <TerminalMic sessionId={terminal.id} />}
            {session && <OpenInBrowserButton session={session} />}
            <IconButton
              icon={maximized ? ArrowsInSimple : ArrowsOutSimple}
              label={maximizeLabel}
              size="sm"
              className="size-7 text-fg-subtle @max-[220px]/pane-header:hidden"
              onClick={onToggleMaximize}
            />
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Pane actions"
                    title="Pane actions"
                    className="text-fg-subtle"
                  >
                    <DotsThree size={ICON_SIZE.md} weight="bold" />
                  </Button>
                }
              />
              <DropdownMenuContent align="end" className="min-w-[190px]">
                {session && (
                  <DropdownMenuItem onClick={() => setRenaming(true)}>
                    <PencilSimple size={ICON_SIZE.sm} />
                    <span>Rename</span>
                  </DropdownMenuItem>
                )}
                {session && <CompactSessionMenuItem session={session} />}
                {session && <ExportSessionMenu session={session} />}
                {canStartLike && (
                  <DropdownMenuItem
                    disabled={atCap}
                    title={atCap ? MAX_PANES_TITLE : undefined}
                    onClick={() => startLike(session, manifest, actions)}
                  >
                    <Plus size={ICON_SIZE.sm} />
                    <span>{newLabel}</span>
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onClick={onToggleMaximize}>
                  {maximized ? (
                    <ArrowsInSimple size={ICON_SIZE.sm} />
                  ) : (
                    <ArrowsOutSimple size={ICON_SIZE.sm} />
                  )}
                  <span>{maximizeLabel}</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={atCap}
                  title={atCap ? MAX_PANES_TITLE : undefined}
                  onClick={() => onSplit("horizontal")}
                >
                  <SquareSplitHorizontal size={ICON_SIZE.sm} />
                  <span>Split right</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={atCap}
                  title={atCap ? MAX_PANES_TITLE : undefined}
                  onClick={() => onSplit("vertical")}
                >
                  <SquareSplitVertical size={ICON_SIZE.sm} />
                  <span>Split down</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem disabled={!hasOtherPanes} onClick={onCloseOthers}>
                  <span>Close other panes</span>
                </DropdownMenuItem>
                {runningTerminal ? (
                  <>
                    <DropdownMenuItem variant="destructive" onClick={() => onCloseTerminal(true)}>
                      <Stop size={ICON_SIZE.sm} />
                      <span>Stop process and close</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => onCloseTerminal(false)}>
                      <X size={ICON_SIZE.sm} />
                      <span>Close, keep running</span>
                    </DropdownMenuItem>
                  </>
                ) : (
                  <DropdownMenuItem onClick={onClose}>
                    <X size={ICON_SIZE.sm} />
                    <span>Close pane</span>
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </ActionContextMenu>

      {session && (
        <InputDialog
          open={renaming}
          onOpenChange={setRenaming}
          title="Rename session"
          label="Name"
          defaultValue={terminal && title === manifest?.name ? "" : session.title}
          confirmLabel="Rename"
          onConfirm={(value) => void renameChatSession(session.id, value)}
        />
      )}
    </>
  );
}
