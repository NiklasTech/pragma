"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import { Warning } from "@phosphor-icons/react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@/shared/components/ui/alert-dialog";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/shared/components/ui/resizable";
import type { GroupImperativeHandle } from "react-resizable-panels";
import { cn } from "@/shared/lib/utils";
import { getWorkspaceName } from "@/shared/lib/workspaceName";
import { useAIStore } from "@/shared/stores/ai";
import { useFileExplorerStore } from "@/shared/stores/fileExplorer";
import { useAgentStore, type AgentStatus } from "@/features/agent/store";

import { BrowserPane } from "../browser/BrowserPane";
import { ChatPanel } from "../components/ChatPanel";
import { TerminalPane } from "../terminal/TerminalPane";
import { FilePreviewPane } from "../preview/FilePreviewPane";
import { useAgentFilePreview } from "../preview/useAgentFilePreview";
import { cancelTerminal, getTerminalEntryStatus } from "../terminal/runner";
import { purgeStaleTerminals } from "../terminal/useStaleTerminals";
import { ChildRunView } from "../children/ChildRunView";
import { PaneCiFailureCard } from "../ci/CiFailureCard";
import { HandoffCard } from "../handoff/HandoffCard";
import { isRunLive, useChildRunsStore } from "../children/runStore";
import { selectAgentState, useAgentStatesStore } from "../state/agentStates";
import { ChatTranscript } from "./ChatTranscript";
import { EmptyLeafView } from "./EmptyLeafView";
import { collectLeaves } from "./layout";
import { usePaneMaximizeStore } from "./maximize";
import { PaneHeader } from "./PaneHeader";
import { edgeAtPointer, paneSizeLimits, type ResizeLock } from "./resizeLock";
import { animateRestore } from "./transition";
import { togglePaneZoom } from "./paneCommands";
import { buildCloseConfirm, type CloseConfirm, type SessionCloseTarget } from "./sessionClose";
import {
  findGroup,
  findLeafGroup,
  MAX_PANES,
  type Leaf,
  type PaneNode,
  type SplitNode,
  type TabsNode,
} from "./operations";
import { usePaneDragStore } from "./paneDrag";
import { PaneDropPreview } from "./PaneDropPreview";
import {
  selectFocusedLeafId,
  selectLeafCount,
  selectRoot,
  useAgentsPanesStore,
  usePaneTreeKey,
} from "./store";

const MIN_PANE_SIZE = `${160}px`;
/** Half of the fine pointer's resize target (`resizeTargetMinimumSize`). */
const EDGE_REACH = 6;

function LeafContent({ leaf, focused }: { leaf: Leaf; focused: boolean }) {
  const rootPath = useFileExplorerStore((state) => state.rootPath) ?? "";
  const activeChatSessionId = useAIStore((state) => state.activeChatSessionId);
  const session = useAIStore((state) =>
    state.chatSessions.find((item) => item.id === leaf.sessionId),
  );
  const runningInBackground = useChildRunsStore((state) =>
    leaf.sessionId ? isRunLive(state.runs[leaf.sessionId]) : false,
  );

  if (leaf.browser) return <BrowserPane leafId={leaf.id} />;
  if (leaf.preview) return <FilePreviewPane path={leaf.preview} rootPath={rootPath} />;
  if (leaf.sessionId === null) return <EmptyLeafView leafId={leaf.id} />;
  if (!session && leaf.rootPath) {
    return (
      <p role="status" className="m-auto p-6 text-center text-ui-sm text-fg-muted">
        Loading from {getWorkspaceName(leaf.rootPath)}…
      </p>
    );
  }
  if (session?.kind === "terminal") {
    return <TerminalPane session={session} />;
  }
  if (runningInBackground) return <ChildRunView sessionId={leaf.sessionId} />;
  if (leaf.sessionId === activeChatSessionId) return <ChatPanel hideHeader focused={focused} />;
  return <ChatTranscript sessionId={leaf.sessionId} />;
}

function PaneView({ node, totalLeaves }: { node: TabsNode; totalLeaves: number }) {
  const rootPath = useFileExplorerStore((state) => state.rootPath) ?? "default";
  const treeKey = usePaneTreeKey(rootPath);
  const root = useAgentsPanesStore((state) => selectRoot(state, treeKey));
  const focusedLeafId = useAgentsPanesStore((state) => selectFocusedLeafId(state, treeKey));
  const focusLeaf = useAgentsPanesStore((state) => state.focusLeaf);
  const closeLeaf = useAgentsPanesStore((state) => state.closeLeaf);
  const swapPanes = useAgentsPanesStore((state) => state.swapPanes);
  const dockPane = useAgentsPanesStore((state) => state.dockPane);
  const splitPane = useAgentsPanesStore((state) => state.splitPane);
  const maximized = usePaneMaximizeStore((state) => state.maximized[rootPath] === node.id);
  const agentStatus = useAgentStore((state) => state.status);
  const runSessionId = useAgentStore((state) => state.runSessionId);
  const chatSessions = useAIStore((state) => state.chatSessions);
  const leaf = node.children.find((child) => child.id === node.activeLeafId) ?? node.children[0];
  const dragging = usePaneDragStore(
    (state) => leaf !== undefined && state.sourceLeafId === leaf.id,
  );
  const dropZone = usePaneDragStore((state) =>
    leaf !== undefined && state.targetLeafId === leaf.id ? state.zone : null,
  );
  const waiting = useAgentStatesStore(selectAgentState(leaf?.sessionId ?? null)) === "needs-you";
  const cardRef = useRef<HTMLDivElement>(null);
  // Closed panes may belong to other repositories, so each one shown here is cleaned up.
  const purgeTerminals = useCallback(async () => {
    const roots = new Set([
      rootPath,
      ...collectLeaves(root).map((item) => item.rootPath ?? rootPath),
    ]);
    for (const path of roots) await purgeStaleTerminals(path);
  }, [root, rootPath]);
  const [pendingClose, setPendingClose] = useState<{
    leafIds: string[];
    confirm: CloseConfirm;
  } | null>(null);

  const requestClose = useCallback(
    (leafIds: string[]) => {
      const leaves = collectLeaves(root);
      const targets: SessionCloseTarget[] = leafIds.map((leafId) => {
        const target = leaves.find((child) => child.id === leafId);
        const session = target?.sessionId
          ? chatSessions.find((item) => item.id === target.sessionId)
          : undefined;
        return {
          sessionId: target?.sessionId ?? null,
          title: session?.title ?? "New thread",
          kind: session?.kind,
          terminalStatus:
            target?.sessionId && session?.kind === "terminal"
              ? getTerminalEntryStatus(target.sessionId)
              : null,
        };
      });

      const confirm = buildCloseConfirm(targets, agentStatus, runSessionId);
      if (!confirm) {
        // The panes leave after their exit animation; only then are their ended terminals unused.
        void Promise.all(leafIds.map((leafId) => closeLeaf(rootPath, leafId)))
          .then(() => purgeTerminals())
          .catch(() => {});
        return;
      }
      setPendingClose({ leafIds, confirm });
    },
    [agentStatus, chatSessions, closeLeaf, purgeTerminals, root, rootPath, runSessionId],
  );

  const handleConfirmClose = useCallback(() => {
    if (!pendingClose) return;
    void Promise.all(pendingClose.leafIds.map((leafId) => closeLeaf(rootPath, leafId)))
      .then(() => purgeTerminals())
      .catch(() => {});
    setPendingClose(null);
  }, [closeLeaf, pendingClose, purgeTerminals, rootPath]);

  if (!leaf) return null;

  const focused = focusedLeafId === leaf.id;
  // With several panes the focused one is framed and the others step back.
  const shared = totalLeaves > 1 && !maximized;
  const isRunOwner = leaf.sessionId !== null && leaf.sessionId === runSessionId;
  const status: AgentStatus =
    isRunOwner || (runSessionId === null && focused) ? agentStatus : "idle";
  const otherLeafIds = collectLeaves(root)
    .map((child) => child.id)
    .filter((id) => id !== leaf.id);

  return (
    <div
      data-pane-group={node.id}
      data-pane-leaf={leaf.id}
      data-pane-status={status}
      data-pane-focused={focused ? "true" : undefined}
      data-pane-maximized={maximized ? "true" : undefined}
      ref={cardRef}
      className={cn(
        "group/pane flex min-h-0 flex-col overflow-hidden rounded-well bg-bg-well ring-1 transition-[box-shadow,opacity,scale] duration-(--motion-base) ease-(--motion-ease-out) ring-inset",
        waiting
          ? "shadow-[0_0_0_3px_var(--color-accent-subtle)] ring-state-needs-you"
          : focused && shared
            ? "ring-accent/55"
            : focused
              ? "ring-fg-default/25"
              : "ring-border-subtle hover:ring-border",
        dragging && "scale-[0.98] opacity-50",
        maximized ? "absolute inset-0 z-30" : "relative h-full",
      )}
    >
      <PaneHeader
        leaf={leaf}
        focused={focused}
        status={status}
        atCap={totalLeaves >= MAX_PANES}
        maximized={maximized}
        hasOtherPanes={otherLeafIds.length > 0}
        onClose={() => requestClose([leaf.id])}
        onCloseTerminal={(stop) => {
          if (stop && leaf.sessionId) cancelTerminal(leaf.sessionId);
          void closeLeaf(rootPath, leaf.id)
            .then(() => purgeTerminals())
            .catch(() => {});
        }}
        onCloseOthers={() => requestClose(otherLeafIds)}
        onToggleMaximize={() => togglePaneZoom(rootPath, leaf.id)}
        onSplit={(direction) => splitPane(rootPath, leaf.id, direction)}
        onDropOn={(targetLeafId, zone) =>
          zone === "center"
            ? swapPanes(rootPath, leaf.id, targetLeafId)
            : dockPane(rootPath, leaf.id, targetLeafId, zone)
        }
      />

      <div
        className={cn(
          "relative min-h-0 flex-1 transition-opacity duration-(--motion-base) ease-(--motion-ease-out)",
          shared && !focused && !waiting && "opacity-75",
        )}
        onPointerDown={() => focusLeaf(rootPath, leaf.id)}
      >
        {/* Insets give the content a definite height in WebKit, so terminals can refit smaller. */}
        <div className="absolute inset-0">
          <LeafContent leaf={leaf} focused={focused} />
        </div>
        <PaneCiFailureCard sessionId={leaf.browser ? null : leaf.sessionId} />
        <HandoffCard
          paneRootPath={rootPath}
          leafId={leaf.id}
          sessionId={leaf.browser ? null : leaf.sessionId}
        />
      </div>

      {dropZone && <PaneDropPreview zone={dropZone} />}

      <AlertDialog
        open={pendingClose !== null}
        onOpenChange={(open) => {
          if (!open) setPendingClose(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogMedia>
              <Warning size={20} className="text-status-warning" />
            </AlertDialogMedia>
            <AlertDialogTitle>{pendingClose?.confirm.title}</AlertDialogTitle>
            <AlertDialogDescription>{pendingClose?.confirm.body}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleConfirmClose}>Close</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function SplitView({ node, totalLeaves }: { node: SplitNode; totalLeaves: number }) {
  const rootPath = useFileExplorerStore((state) => state.rootPath) ?? "default";
  const setSplitSizes = useAgentsPanesStore((state) => state.setSplitSizes);
  const paneMaximized = usePaneMaximizeStore((state) => rootPath in state.maximized);
  const orientation = node.direction === "horizontal" ? "horizontal" : "vertical";
  const childKey = node.children.map((child) => child.id).join("|");
  // Panels re-register when defaultSize changes, so it only follows the store when children change.
  const [initial, setInitial] = useState({ key: childKey, sizes: node.sizes });
  if (initial.key !== childKey) setInitial({ key: childKey, sizes: node.sizes });
  const defaultSizes = initial.key === childKey ? initial.sizes : node.sizes;
  const groupRef = useRef<GroupImperativeHandle>(null);
  const [lock, setLock] = useState<ResizeLock | null>(null);

  const dragging = useRef(false);

  // A drag moves only the two panes beside the edge. The other panes are held while the pointer
  // is on that edge: limits that change during a drag would end it.
  const followPointer = (event: PointerEvent<HTMLDivElement>) => {
    if (dragging.current) return;
    const edges = [...event.currentTarget.children]
      .filter((child) => child.hasAttribute("data-separator"))
      .map((edge) => edge.getBoundingClientRect());
    const handle = edgeAtPointer(edges, event.clientX, event.clientY, orientation, EDGE_REACH);
    if (handle === (lock?.handle ?? -1)) return;
    const layout = groupRef.current?.getLayout();
    setLock(
      handle === -1 || !layout
        ? null
        : { handle, sizes: node.children.map((child) => layout[child.id] ?? 0) },
    );
  };

  const startDrag = () => {
    if (!lock) return;
    dragging.current = true;
    const release = () => {
      dragging.current = false;
      setLock(null);
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
    };
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
  };

  return (
    <ResizablePanelGroup
      id={node.id}
      orientation={orientation}
      groupRef={groupRef}
      onPointerMoveCapture={followPointer}
      onPointerLeave={() => !dragging.current && setLock(null)}
      onPointerDownCapture={startDrag}
      className="h-full w-full"
      disabled={paneMaximized}
      resizeTargetMinimumSize={{ fine: 12, coarse: 24 }}
      onLayoutChanged={(layout, meta) => {
        if (!meta.isUserInteraction) return;
        const sizes = node.children.map((child) => layout[child.id] ?? 100 / node.children.length);
        setSplitSizes(rootPath, node.id, sizes);
      }}
    >
      {node.children.flatMap((child, index) => [
        <ResizablePanel
          key={child.id}
          id={child.id}
          defaultSize={`${defaultSizes[index] ?? 100 / node.children.length}%`}
          {...paneSizeLimits(index, lock, MIN_PANE_SIZE)}
        >
          <PaneNodeView node={child} totalLeaves={totalLeaves} />
        </ResizablePanel>,
        index < node.children.length - 1 ? (
          <ResizableHandle
            key={`${child.id}-handle`}
            className="w-pane rounded-full bg-transparent transition-colors duration-(--motion-fast) hover:bg-fg-subtle/20 data-[resize-handle-active]:bg-fg-subtle/35 aria-[orientation=horizontal]:h-pane aria-[orientation=horizontal]:w-full"
          />
        ) : null,
      ])}
    </ResizablePanelGroup>
  );
}

function PaneNodeView({ node, totalLeaves }: { node: PaneNode; totalLeaves: number }) {
  if (node.type === "split") {
    return <SplitView key={node.id} node={node} totalLeaves={totalLeaves} />;
  }
  return <PaneView key={node.id} node={node} totalLeaves={totalLeaves} />;
}

function isTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.closest("input, textarea, select, .xterm, [role='menu'], [role='dialog']") !== null
  );
}

export function PaneTree() {
  const rootPath = useFileExplorerStore((state) => state.rootPath) ?? "default";
  const treeKey = usePaneTreeKey(rootPath);
  const root = useAgentsPanesStore((state) => selectRoot(state, treeKey));
  const totalLeaves = useAgentsPanesStore((state) => selectLeafCount(state, treeKey));
  const focusedLeafId = useAgentsPanesStore((state) => selectFocusedLeafId(state, treeKey));
  const maximizedGroupId = usePaneMaximizeStore((state) => state.maximized[rootPath] ?? null);
  const restore = usePaneMaximizeStore((state) => state.restore);
  useAgentFilePreview(rootPath === "default" ? null : rootPath);

  const focusedGroupId = focusedLeafId ? (findLeafGroup(root, focusedLeafId)?.id ?? null) : null;
  const maximizedExists = maximizedGroupId !== null && findGroup(root, maximizedGroupId) !== null;

  useEffect(() => {
    if (!maximizedGroupId) return;
    // A closed pane, a new pane or focus elsewhere brings the full layout back.
    if (!maximizedExists || (focusedGroupId !== null && focusedGroupId !== maximizedGroupId)) {
      restore(rootPath);
    }
  }, [focusedGroupId, maximizedExists, maximizedGroupId, restore, rootPath]);

  useEffect(() => {
    if (!maximizedGroupId) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || isTextEntry(event.target)) return;
      const card = document.querySelector<HTMLElement>("[data-pane-maximized='true']");
      // The agents view stays mounted behind the code tab; a key there is not meant for it.
      if (!card?.checkVisibility()) return;
      animateRestore(card, () => restore(rootPath));
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [maximizedGroupId, restore, rootPath]);

  if (!root) return null;

  return (
    <div className="relative min-h-0 flex-1">
      <div className="relative h-full w-full">
        <PaneNodeView node={root} totalLeaves={totalLeaves} />
      </div>
    </div>
  );
}
