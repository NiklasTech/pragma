import { useOpenRepositoriesStore } from "@/shared/stores/openRepositories";

import { focusAttentionSession } from "../../notifications/focusSession";
import { findPaneInSpace } from "../../panes/foreignPanes";
import { revealPane } from "../../panes/paneCommands";
import { useAgentsPanesStore } from "../../panes/store";
import { clearOutcome } from "../store";

/// Shows the session's pane: its tab in the active space, else the session opens where it belongs.
export function goToSession(sessionId: string): void {
  clearOutcome(sessionId);
  const { spaces, activeSpaceId } = useOpenRepositoriesStore.getState();
  const space = spaces.find((candidate) => candidate.id === activeSpaceId);
  const pane = space && findPaneInSpace(space, useAgentsPanesStore.getState().trees, sessionId);
  if (pane) {
    revealPane(space.id, pane.tabId, pane.leafId);
    return;
  }
  focusAttentionSession(sessionId);
}
