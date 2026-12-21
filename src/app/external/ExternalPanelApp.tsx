import { useCallback, useEffect, useMemo, useRef } from "react";
import { emit } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useGlobalShortcuts } from "@/shared/hooks/useGlobalShortcuts";
import { useGuardedShortcutActions, useNativeAppMenu } from "@/app/useNativeAppMenu";
import { useAppShortcutActions } from "@/app/useAppShortcutActions";
import { WindowResizeHandles } from "@/shell/chrome/WindowResizeHandles";
import { useLayoutStore } from "@/shared/layout";
import { whenCrossWindowSyncReady } from "@/shared/stores/sync/crossWindowSync";
import { getFloatingContext } from "@/shared/lib/windowScope";
import { unlistenQuietly } from "@/shared/lib/unlisten";
import { LayoutTreeRenderer } from "@/shell/layout/components/LayoutTreeRenderer";
import { panelLabel } from "@/shell/layout/components/panels/panelLabels";
import type { LayoutNode } from "@/shared/layout/tree/types";
import { ExternalWindowTitlebar } from "./ExternalWindowTitlebar";

const useNativeWindowChrome =
  typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent);

function externalTitle(child: LayoutNode): string {
  if (child.type === "panel") return panelLabel(child.kind);
  if (child.type === "tabs") {
    if (child.children.length === 1) return panelLabel(child.children[0].kind);
    return `${child.children.length} tabs`;
  }
  return "Floating Panel";
}

interface ExternalPanelAppProps {
  nodeId: string;
}

export function ExternalPanelApp({ nodeId }: ExternalPanelAppProps) {
  const node = useLayoutStore((s) => s.floating.find((f) => f.id === nodeId));
  const title = useMemo(() => (node ? externalTitle(node.child) : "Pragma"), [node]);
  const actions = useGuardedShortcutActions(useAppShortcutActions());

  const docking = useRef(false);
  const dock = useCallback(() => {
    docking.current = true;
    void getCurrentWindow().close();
  }, []);

  useGlobalShortcuts(actions);
  useNativeAppMenu(actions);

  useEffect(() => {
    const win = getCurrentWindow();
    const parent = getFloatingContext().parent;
    // Announce readiness only after the store sync listeners are registered,
    // otherwise the parent's snapshot can be emitted before we listen for it.
    void whenCrossWindowSyncReady().then(() =>
      emit("pragma:external:ready", { label: win.label, nodeId, parent }),
    );

    const setupCloseListener = async () => {
      return win.onCloseRequested(async () => {
        await emit("pragma:external:close", { label: win.label, dock: docking.current });
      });
    };

    let unlisten: (() => void) | null = null;
    void setupCloseListener().then((fn) => {
      unlisten = fn;
    });

    return () => {
      void unlistenQuietly(unlisten);
    };
  }, [nodeId]);

  return (
    <>
      <WindowResizeHandles />
      <div className="flex h-screen w-screen flex-col overflow-hidden bg-bg-root text-fg-default">
        {!useNativeWindowChrome && <ExternalWindowTitlebar title={title} onDock={dock} />}
        <div className="min-h-0 flex-1 overflow-hidden">
          {node ? (
            <LayoutTreeRenderer node={node.child} />
          ) : (
            <div className="flex h-full items-center justify-center text-ui-sm text-fg-muted">
              {nodeId ? "Loading panel snapshot…" : "This window is missing its panel id."}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
