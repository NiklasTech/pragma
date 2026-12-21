import { useEffect, useRef } from "react";
import { Browser, Terminal as TerminalIcon, Plus } from "@phosphor-icons/react";

import { useTerminalStore } from "@/shared/stores/terminal";
import { useFileExplorerStore } from "@/shared/stores/fileExplorer";
import { useTerminalSettingsSync } from "@/shared/hooks/useTerminalSettingsSync";
import { useLayoutStore } from "@/shared/layout";
import { findPanelByKind } from "@/shared/layout/tree/operations";
import { resolvePanelActiveSessionId } from "@/shared/lib/terminal-panels";
import { PanelEmptyState } from "@/shared/components/PanelEmptyState";
import { Button } from "@/shared/components/ui/button";
import { IconButton } from "@/shared/components/ui/icon-button";
import { showAddress } from "@/features/live-server/openLive";
import { NewTerminalButton } from "./NewTerminalButton";
import { TerminalActionsMenu } from "./TerminalActionsMenu";
import { TerminalSession } from "./TerminalSession";
import { RunTerminalSession } from "./RunTerminalSession";
import { TerminalTabs } from "./TerminalTabs";
import { useSessionAddress } from "../hooks/useSessionAddress";
import { retainScrollbackPersistence } from "../terminalScrollback";

interface TerminalProps {
  panelId?: string;
}

export function Terminal({ panelId }: TerminalProps) {
  useTerminalSettingsSync();
  const sessions = useTerminalStore((s) => s.sessions);
  const activeByPanel = useTerminalStore((s) => s.activeByPanel);
  const defaultShell = useTerminalStore((s) => s.defaultShell);
  const shellResolved = useTerminalStore((s) => s.shellResolved);
  const reloadSession = useTerminalStore((s) => s.reloadSession);
  const addSession = useTerminalStore((s) => s.addSession);
  const rootPath = useFileExplorerStore((s) => s.rootPath);
  const prevDefaultShellRef = useRef(defaultShell);

  // Orphan sessions without a panelId are shown in the first terminal panel.
  const layoutRoot = useLayoutStore((s) => s.root);
  const firstTerminalPanelId = findPanelByKind(layoutRoot, "terminal")?.id;
  const panelSessions = sessions.filter(
    (s) => s.panelId === panelId || (s.panelId == null && panelId === firstTerminalPanelId),
  );
  const activeSessionId = resolvePanelActiveSessionId(
    panelSessions.map((session) => session.id),
    panelId ? activeByPanel[panelId] : undefined,
  );

  const address = useSessionAddress(
    panelSessions.find((session) => session.id === activeSessionId),
  );

  useEffect(() => retainScrollbackPersistence(), []);

  useEffect(() => {
    if (panelSessions.length > 0 || !shellResolved) return;

    useTerminalStore.getState().ensureInitialSession({
      id: crypto.randomUUID(),
      name: "Terminal",
      type: "shell",
      shell: defaultShell,
      cwd: rootPath ?? undefined,
      panelId,
      isActive: true,
    });
  }, [panelSessions.length, shellResolved, defaultShell, rootPath, panelId]);

  useEffect(() => {
    const previous = prevDefaultShellRef.current;
    prevDefaultShellRef.current = defaultShell;

    if (previous.length > 0 && previous !== defaultShell && activeSessionId) {
      void reloadSession(activeSessionId, defaultShell);
    }
  }, [defaultShell, activeSessionId, reloadSession]);

  const showShellError = shellResolved && defaultShell.length === 0 && panelSessions.length === 0;

  const handleNewSession = (repository: string | null = rootPath) => {
    addSession({
      id: crypto.randomUUID(),
      name: `Terminal ${panelSessions.length + 1}`,
      type: "shell",
      shell: defaultShell,
      cwd: repository ?? undefined,
      panelId,
      isActive: true,
    });
  };

  const handleSplit = () => {
    if (panelId) {
      useLayoutStore.getState().splitPanel(panelId, "horizontal", "terminal");
    }
  };

  const handleClosePanel = () => {
    if (panelId) {
      useLayoutStore.getState().closePanel(panelId);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-bg-root">
      <div className="flex h-tab shrink-0 items-center gap-2 border-b border-border-subtle pr-1.5">
        <TerminalTabs
          sessions={panelSessions}
          activeSessionId={activeSessionId}
          panelId={panelId}
        />
        <div className="flex shrink-0 items-center gap-0.5">
          {address && (
            <IconButton
              icon={Browser}
              size="sm"
              label={`Open ${address} in the preview`}
              className="text-fg-subtle"
              onClick={() => showAddress(address)}
            />
          )}
          <NewTerminalButton onCreate={handleNewSession} />
          <TerminalActionsMenu
            sessionId={activeSessionId}
            onSplit={panelId ? handleSplit : undefined}
            onClosePanel={panelId ? handleClosePanel : undefined}
          />
        </div>
      </div>
      <div className="relative flex-1 min-h-0">
        {showShellError ? (
          <PanelEmptyState
            icon={TerminalIcon}
            title="No shell available"
            description="Pragma could not resolve a default shell. Check your PATH or set a shell in Settings > Terminal."
          />
        ) : panelSessions.length === 0 ? (
          <PanelEmptyState
            icon={TerminalIcon}
            title="No sessions"
            description="Start a new shell session in this panel."
          >
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleNewSession()}
              className="gap-2"
            >
              <Plus size={14} />
              New session
            </Button>
          </PanelEmptyState>
        ) : (
          panelSessions.map((session) =>
            session.type === "run" ? (
              <RunTerminalSession
                key={session.id}
                session={session}
                isActive={session.id === activeSessionId}
              />
            ) : (
              <TerminalSession
                key={session.id}
                session={session}
                isActive={session.id === activeSessionId}
              />
            ),
          )
        )}
      </div>
    </div>
  );
}
