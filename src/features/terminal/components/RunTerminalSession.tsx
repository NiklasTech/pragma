import { useEffect, useRef, useState } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import "@xterm/xterm/css/xterm.css";
import {
  useTerminalStore,
  type TerminalSession as TerminalSessionType,
} from "@/shared/stores/terminal";
import { useSettingsStore } from "@/shared/stores/settings";
import { useTheme } from "@/theme";
import { unlistenQuietly } from "@/shared/lib/unlisten";
import { getXtermTheme } from "@/shared/lib/theme/xterm-theme";
import { dispatchTerminalSelection } from "@/shared/lib/terminal-events";
import { copyToClipboard } from "@/shared/lib/clipboard";
import { registerTerminalOutput } from "../terminalOutput";
import { loadRenderAddons, passAppShortcuts } from "../terminalAddons";
import { useTerminalFind } from "../hooks/useTerminalFind";
import { useTerminalHeaderEvents } from "../hooks/useTerminalHeaderEvents";
import { useCopyOnSelect } from "../hooks/useTerminalPreferences";
import { TerminalFindBar } from "./TerminalFindBar";
import {
  pathLinkProvider,
  urlLinkHandler,
  hyperlinkHandler,
} from "@/features/terminal/lib/terminalLinkProvider";
import { useFileExplorerStore } from "@/shared/stores/fileExplorer";
import { TAB_SELECT_SHORTCUTS } from "@/shared/lib/shortcuts";
import { useRunConfigStore } from "@/shared/stores/runConfig";
import { createRunOutputReplay } from "../runOutputReplay";

interface RunOutputEvent {
  process_id: string;
  data: string;
  seq: number;
}

interface RunStatusEvent {
  process_id: string;
  status: "running" | "failed" | "stopped";
  exit_code: number | null;
}

interface RunTerminalSessionProps {
  session: TerminalSessionType;
  isActive: boolean;
}

export function RunTerminalSession({ session, isActive }: RunTerminalSessionProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const [termState, setTermState] = useState<XTerm | null>(null);
  const fontSize = useTerminalStore((s) => s.fontSize);
  const fontFamily = useTerminalStore((s) => s.fontFamily);
  const fontId = useTerminalStore((s) => s.fontId);
  const scrollback = useTerminalStore((s) => s.scrollback);
  const lineHeight = useSettingsStore((s) => s.terminal.lineHeight);
  const terminalFontFamily = fontId || fontFamily;
  const { themeId, resolvedMode, terminalThemeId } = useTheme();

  useEffect(() => {
    let disposed = false;
    let unlistenOutput: (() => void) | null = null;
    let unlistenStatus: (() => void) | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let resizeTimer: ReturnType<typeof setTimeout> | null = null;
    let unregisterOutput: (() => void) | null = null;
    let disposeInput: (() => void) | null = null;

    async function setup() {
      if (!containerRef.current) return;

      const fontsReady = document.fonts?.ready;
      if (fontsReady) {
        await Promise.race([fontsReady, new Promise<void>((resolve) => setTimeout(resolve, 300))]);
      }
      if (disposed) return;

      const t = new XTerm({
        fontSize,
        fontFamily: `${terminalFontFamily}, Consolas, Courier New, monospace`,
        lineHeight,
        cursorBlink: false,
        convertEol: true,
        scrollback,
        theme: getXtermTheme(),
        allowProposedApi: true,
        linkHandler: hyperlinkHandler((url) => void invoke("open_external_url", { url })),
      });
      const fit = new FitAddon();
      fitRef.current = fit;
      t.loadAddon(fit);
      t.loadAddon(
        new WebLinksAddon(urlLinkHandler((url) => void invoke("open_external_url", { url }))),
      );
      t.registerLinkProvider(
        pathLinkProvider(t, () => session.cwd ?? useFileExplorerStore.getState().rootPath),
      );
      t.open(containerRef.current);
      loadRenderAddons(t);
      passAppShortcuts(t, ["search.find", "view.focusCommandLine", ...TAB_SELECT_SHORTCUTS]);
      termRef.current = t;
      unregisterOutput = registerTerminalOutput(session.id, t);
      setTermState(t);

      const processId = session.processId;
      if (!processId) return;

      // The process runs in a terminal: keys answer its prompts, the view's size becomes its size.
      // A hidden tab measures no real size; it sends its size once it is shown and fitted.
      const sendSize = () => {
        if (!containerRef.current?.checkVisibility()) return;
        void invoke("run_resize", { processId, cols: t.cols, rows: t.rows }).catch(() => {});
      };
      const input = t.onData(
        (data) => void invoke("run_write", { processId, data }).catch(() => {}),
      );
      const resize = t.onResize(sendSize);
      disposeInput = () => {
        input.dispose();
        resize.dispose();
      };

      const output = createRunOutputReplay((data) => t.write(data));
      let statusShown = false;
      const showStatus = (status: string, exitCode: number | null) => {
        statusShown = true;
        const codeText = exitCode !== null ? ` (exit code ${exitCode})` : "";
        t.writeln(`\r\n[process ${status}${codeText}]`);
      };

      unlistenOutput = await listen<RunOutputEvent>("run_output", (event) => {
        if (event.payload.process_id === processId) {
          output.live(event.payload);
        }
      });

      unlistenStatus = await listen<RunStatusEvent>("run_status_changed", (event) => {
        if (event.payload.process_id === processId) {
          showStatus(event.payload.status, event.payload.exit_code);
        }
      });

      // Output from before the tab listened, e.g. a task that already finished.
      const snapshot = await invoke<{ data: string; seq: number }>("run_output_snapshot", {
        processId,
      }).catch(() => ({ data: "", seq: 0 }));
      if (disposed) {
        void unlistenQuietly(unlistenOutput);
        void unlistenQuietly(unlistenStatus);
        return;
      }
      fit.fit();
      sendSize();
      output.replay(snapshot);
      const ended = useRunConfigStore.getState().processes.find((p) => p.id === processId);
      if (!statusShown && ended && ended.status !== "running") {
        showStatus(ended.status, ended.exitCode);
      }

      resizeObserver = new ResizeObserver(() => {
        if (resizeTimer) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
          resizeTimer = null;
          fit.fit();
        }, 120);
      });
      resizeObserver.observe(containerRef.current);

      requestAnimationFrame(() => fit.fit());
      setTimeout(() => fit.fit(), 100);
    }

    void setup();

    return () => {
      disposed = true;
      if (resizeTimer) clearTimeout(resizeTimer);
      void unlistenQuietly(unlistenOutput);
      void unlistenQuietly(unlistenStatus);
      resizeObserver?.disconnect();
      disposeInput?.();
      unregisterOutput?.();
      termRef.current?.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [session.processId, fontSize, terminalFontFamily, scrollback, lineHeight]);

  useEffect(() => {
    if (!termRef.current) return;
    const frame = requestAnimationFrame(() => {
      if (!termRef.current) return;
      termRef.current.options.theme = getXtermTheme();
      termRef.current.refresh(0, termRef.current.rows - 1);
    });
    return () => cancelAnimationFrame(frame);
  }, [themeId, resolvedMode, terminalThemeId]);

  useEffect(() => {
    if (isActive && termRef.current && fitRef.current) {
      termRef.current.focus();
      fitRef.current.fit();
    }
  }, [isActive]);

  useEffect(() => {
    if (!termState) return;
    const disposable = termState.onSelectionChange(() => {
      dispatchTerminalSelection(termState.getSelection());
    });
    return () => disposable.dispose();
  }, [termState]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!event.ctrlKey) return;
      const container = containerRef.current;
      if (!container) return;
      const activeElement = document.activeElement;
      if (!activeElement || !container.contains(activeElement)) return;

      const key = event.key.toLowerCase();
      if (key === "c") {
        const term = termRef.current;
        const selection = term?.getSelection();
        if (selection) {
          void copyToClipboard(selection);
          term?.clearSelection();
          event.preventDefault();
          event.stopPropagation();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [termState]);

  useCopyOnSelect(termState);

  const find = useTerminalFind(termState, rootRef, session.id);
  useTerminalHeaderEvents(termState, session.id);

  return (
    <div
      ref={rootRef}
      data-terminal-find
      className="relative h-full w-full"
      style={{ display: isActive ? "block" : "none" }}
    >
      {find.open && (
        <TerminalFindBar
          search={find.search}
          focusRequest={find.focusRequest}
          onClose={find.close}
        />
      )}
      <div ref={containerRef} className="relative h-full w-full overflow-hidden" />
    </div>
  );
}
