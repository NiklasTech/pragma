import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef } from "react";

import { unlistenQuietly } from "@/shared/lib/unlisten";
import { useAIStore } from "@/shared/stores/ai";

import { findPreviewLeaf } from "../panes/operations";
import { paneTreeKey, selectRoot, useAgentsPanesStore } from "../panes/store";
import { useAgentStatesStore } from "../state/agentStates";
import { sessionCwd } from "../worktree/cwd";
import { agentPreviewTarget, type PreviewSessionPlace } from "./agentPreview";
import { createGitSettle } from "./gitSettle";
import { openAgentPreview } from "./open";
import { useAgentPreviewStore } from "./store";

/** Worktree folders already watched; the window drops its watchers when it closes. */
const watched = new Set<string>();

/** How long after a turn ends its file writes still count; the watcher reports them late. */
const AFTER_TURN_MS = 5000;

/** How long a written file waits for a git change that would show it came from git, not the agent. */
const GIT_SETTLE_MS = 1500;

function sessionPlaces(rootPath: string): PreviewSessionPlace[] {
  const { chatSessions, workEnvironments } = useAIStore.getState();
  const states = useAgentStatesStore.getState().entries;
  const now = Date.now();
  return chatSessions
    .filter((session) => session.rootPath === rootPath && !session.archived)
    .map((session) => {
      const entry = states[session.id];
      return {
        sessionId: session.id,
        cwd: sessionCwd(session, workEnvironments, rootPath),
        working:
          entry !== undefined &&
          (entry.state === "working" || now - entry.changedAt < AFTER_TURN_MS),
      };
    });
}

/**
 * Opens a live preview beside the agents when a working agent writes a Markdown or HTML file,
 * and remembers the file for the pane header's Preview button. A preview the user closed stays
 * closed for that file. Files that a checkout, pull or rebase rewrote do not count.
 */
export function useAgentFilePreview(rootPath: string | null): void {
  const shownPath = useRef<string | null>(null);

  useEffect(() => {
    if (!rootPath) return;
    for (const place of sessionPlaces(rootPath)) {
      if (place.cwd === rootPath || watched.has(place.cwd)) continue;
      watched.add(place.cwd);
      invoke("workspace_watch", { root: place.cwd }).catch(() => watched.delete(place.cwd));
    }

    const settle = createGitSettle(GIT_SETTLE_MS);
    let unlisten: (() => void) | null = null;
    let unlistenGit: (() => void) | null = null;
    let disposed = false;
    void listen<{ root: string; paths: string[] }>("workspace-fs-changed", (event) => {
      const target = agentPreviewTarget(event.payload.paths, sessionPlaces(rootPath));
      if (!target) return;
      settle.fileChanged(event.payload.root, () => {
        const store = useAgentPreviewStore.getState();
        store.note(target.sessionId, target.path);
        if (!store.dismissed.includes(target.path)) openAgentPreview(rootPath, target.path, false);
      });
    }).then((stop) => {
      if (disposed) void unlistenQuietly(stop);
      else unlisten = stop;
    });
    void listen<{ root: string }>("workspace-git-changed", (event) => {
      settle.gitChanged(event.payload.root);
    }).then((stop) => {
      if (disposed) void unlistenQuietly(stop);
      else unlistenGit = stop;
    });

    // A preview pane that goes away was closed by the user: its file stops opening by itself.
    const key = paneTreeKey(rootPath);
    shownPath.current =
      findPreviewLeaf(selectRoot(useAgentsPanesStore.getState(), key))?.preview ?? null;
    const unsubscribe = useAgentsPanesStore.subscribe((state) => {
      const now = findPreviewLeaf(selectRoot(state, key))?.preview ?? null;
      if (shownPath.current && now === null) {
        useAgentPreviewStore.getState().dismiss(shownPath.current);
      }
      shownPath.current = now;
    });

    return () => {
      disposed = true;
      settle.dispose();
      unsubscribe();
      void unlistenQuietly(unlisten);
      void unlistenQuietly(unlistenGit);
    };
  }, [rootPath]);
}
