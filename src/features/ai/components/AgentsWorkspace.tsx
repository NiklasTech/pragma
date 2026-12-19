"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { cn } from "@/shared/lib/utils";
import { CARD_CLASS } from "@/shared/lib/surfaces";
import { repositorySessions, useAIStore } from "@/shared/stores/ai";
import { useFileExplorerStore } from "@/shared/stores/fileExplorer";
import { useOpenRepositoriesStore } from "@/shared/stores/openRepositories";
import { activeTab } from "@/shared/stores/spaces/model";
import { useAgentStore } from "@/features/agent/store";
import { ThreadList } from "@/features/ai/threads/ThreadList";
import { ThreadsDrawer } from "@/features/ai/threads/ThreadsDrawer";
import { AgentForm } from "@/features/ai/named-agents/AgentForm";
import { AgentPage } from "@/features/ai/named-agents/AgentPage";
import { createAgentChat } from "@/features/ai/named-agents/createChat";
import { useNamedAgentsStore } from "@/features/ai/named-agents/store";
import { useNamedAgentsUiStore } from "@/features/ai/named-agents/ui";
import { TaskBoard } from "@/features/ai/tasks/TaskBoard";
import { useTasksStore } from "@/features/ai/tasks/store";
import { useTasksUiStore } from "@/features/ai/tasks/ui";

import { ActivityPage } from "../activity/page/ActivityPage";
import { AgentsHome } from "./AgentsHome";
import { chatSessionFor } from "../panes/chatSession";
import { PaneTree } from "../panes/PaneTree";
import { openInRepository } from "../sessions/openInRepository";
import { purgeStaleTerminals } from "../terminal/useStaleTerminals";
import { removeOrphanWorktrees } from "../worktree/orphans";
import { usePullRequestChecks } from "../worktree/usePullRequestChecks";
import { useAgentCiChecks } from "../ci/useAgentCiChecks";
import { useHandoffFeed } from "../handoff/useHandoffFeed";
import {
  selectFocusedSessionId,
  selectRoot,
  useAgentsPanesStore,
  usePaneTreeKey,
} from "../panes/store";
import { keepsForeignPane } from "../panes/foreignPanes";
import { useLoadedRepositoriesStore } from "../sessions/repositorySessions";
import { useAgentsUiStore } from "../store/agentsUi";

export function AgentsWorkspace() {
  const activeChatSessionId = useAIStore((state) => state.activeChatSessionId);
  const setActiveChatSession = useAIStore((state) => state.setActiveChatSession);
  const chatSessions = useAIStore((state) => state.chatSessions);
  const loadSessions = useAIStore((state) => state.loadSessions);
  const rootPath = useFileExplorerStore((state) => state.rootPath) ?? "default";

  const treeKey = usePaneTreeKey(rootPath);
  const root = useAgentsPanesStore((state) => selectRoot(state, treeKey));
  const focusedSessionId = useAgentsPanesStore((state) => selectFocusedSessionId(state, treeKey));
  const focusOrder = useAgentsPanesStore((state) => state.trees[treeKey]?.focusOrder);
  const syncSessions = useAgentsPanesStore((state) => state.syncSessions);

  const showActivity = useOpenRepositoriesStore((state) => {
    const space = state.spaces.find((candidate) => candidate.id === state.activeSpaceId);
    return space ? activeTab(space)?.kind === "activity" : false;
  });
  const threadsColumn = useAgentsUiStore((state) => state.threadsPinned && state.threadsOpen);

  const agents = useNamedAgentsStore((state) => state.agents);
  const view = useNamedAgentsUiStore((state) => state.view);
  const selectedAgentId = useNamedAgentsUiStore((state) => state.selectedAgentId);
  const creatingAgent = useNamedAgentsUiStore((state) => state.creatingAgent);
  const formAgentId = useNamedAgentsUiStore((state) => state.formAgentId);
  const selectAgent = useNamedAgentsUiStore((state) => state.selectAgent);
  const startEditingAgent = useNamedAgentsUiStore((state) => state.startEditingAgent);
  const closeAgentForm = useNamedAgentsUiStore((state) => state.closeAgentForm);

  const boardOpen = useTasksUiStore((state) => state.boardOpen);
  const closeBoard = useTasksUiStore((state) => state.closeBoard);

  useEffect(() => {
    useAgentStore.getState().setModeActive(true);
  }, []);

  // Sessions of the previous folder stay in the store until the new folder has loaded.
  const [loadedRoot, setLoadedRoot] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    void loadSessions(rootPath).then(() => {
      if (current) setLoadedRoot(rootPath);
    });
    return () => {
      current = false;
    };
  }, [loadSessions, rootPath]);

  useEffect(() => {
    if (rootPath === "default" || useTasksStore.getState().byRoot[rootPath]) return;
    void useTasksStore.getState().load(rootPath);
  }, [rootPath]);

  const previousFocusRef = useRef(focusedSessionId);
  useEffect(() => {
    if (previousFocusRef.current === focusedSessionId) return;
    previousFocusRef.current = focusedSessionId;
    closeBoard();
  }, [focusedSessionId, closeBoard]);

  const sessionIds = useMemo(
    () => repositorySessions(chatSessions, rootPath).map((session) => session.id),
    [chatSessions, rootPath],
  );

  const openRoots = useOpenRepositoriesStore((state) => state.paths);
  const loadedRoots = useLoadedRepositoriesStore((state) => state.paths);
  useEffect(() => {
    if (chatSessions.length === 0 || loadedRoot !== rootPath) return;
    const known = new Set(chatSessions.map((session) => session.id));
    syncSessions(rootPath, sessionIds, (sessionRoot, sessionId) =>
      keepsForeignPane(sessionRoot, sessionId, openRoots, loadedRoots, known),
    );
  }, [
    chatSessions,
    loadedRoot,
    loadedRoots,
    openRoots,
    rootPath,
    sessionIds,
    syncSessions,
    treeKey,
  ]);

  // Terminals from an earlier run that no pane shows and no CLI can resume are dropped once loaded.
  useEffect(() => {
    if (loadedRoot !== rootPath) return;
    void purgeStaleTerminals(rootPath).catch(() => {});
  }, [loadedRoot, rootPath]);

  // Worktrees left by deleted sessions or older versions; runs after loading migrated legacy worktrees.
  useEffect(() => {
    if (loadedRoot !== rootPath) return;
    void removeOrphanWorktrees(rootPath).catch(() => {});
  }, [loadedRoot, rootPath]);

  usePullRequestChecks(rootPath, loadedRoot === rootPath);
  useAgentCiChecks(rootPath, loadedRoot === rootPath);
  useHandoffFeed();

  // The tab's chat stays the live one while the focus is in a terminal beside it.
  const chatSessionId = chatSessionFor(
    { root, focusedSessionId, focusOrder: focusOrder ?? [] },
    (id) => {
      const session = chatSessions.find((item) => item.id === id);
      return session !== undefined && session.kind !== "terminal";
    },
  );
  useEffect(() => {
    if (!chatSessionId || chatSessionId === activeChatSessionId) return;
    setActiveChatSession(chatSessionId);
  }, [chatSessionId, activeChatSessionId, setActiveChatSession]);

  const selectedAgent = agents.find((agent) => agent.id === selectedAgentId) ?? null;
  const formAgent = formAgentId ? (agents.find((agent) => agent.id === formAgentId) ?? null) : null;
  const showForm = creatingAgent || formAgentId !== null;
  const focusedSession = chatSessions.find((session) => session.id === focusedSessionId);
  const focusedBelongsToSelected =
    selectedAgent !== null && focusedSession?.agentId === selectedAgent.id;
  const showAgentPage =
    !showForm && view === "agents" && selectedAgent !== null && !focusedBelongsToSelected;
  const showBoard = boardOpen && view === "sessions";
  // Panes are wells on the ground; everything else keeps its card.
  const showWells = !showActivity && !showForm && !showAgentPage && !showBoard && root !== null;

  const handleNewChat = (agentId: string, chatRoot: string) => {
    const agent = agents.find((item) => item.id === agentId);
    if (!agent) return;
    void createAgentChat(chatRoot, agent)
      .then((session) => openInRepository(chatRoot, session.id))
      .catch(() => {});
  };

  return (
    <div className="relative flex min-h-0 flex-1 gap-1.5 overflow-hidden pr-1.5 pb-1.5">
      {threadsColumn && (
        <aside aria-label="Threads" className="flex h-full w-[256px] shrink-0 flex-col">
          <ThreadList />
        </aside>
      )}

      <section
        aria-label="Transcript"
        className={cn(!showWells && CARD_CLASS, "flex min-w-0 flex-1 flex-col")}
      >
        {showActivity ? (
          <ActivityPage />
        ) : showForm ? (
          <AgentForm
            agent={formAgent ?? undefined}
            onCancel={closeAgentForm}
            onSaved={(saved) => selectAgent(saved.id)}
          />
        ) : showAgentPage && selectedAgent ? (
          <AgentPage
            agent={selectedAgent}
            onNewChat={(chatRoot) => handleNewChat(selectedAgent.id, chatRoot)}
            onEdit={() => startEditingAgent(selectedAgent.id)}
            onDeleted={() => selectAgent(null)}
          />
        ) : (
          <>
            {showBoard && <TaskBoard />}
            {/* The pane tree stays mounted under the board so a live run keeps its chat. */}
            {root ? (
              <div className={showBoard ? "hidden" : "contents"}>
                <PaneTree />
              </div>
            ) : (
              !showBoard && <AgentsHome />
            )}
          </>
        )}
      </section>

      <ThreadsDrawer />
    </div>
  );
}
