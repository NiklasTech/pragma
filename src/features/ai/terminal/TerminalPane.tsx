import { useEffect, useRef, useState } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { invoke } from "@tauri-apps/api/core";
import "@xterm/xterm/css/xterm.css";

import { PRAGMA_PATH_MIME } from "@/shared/lib/pragma-drag";
import { getIsMac, matchShortcut } from "@/shared/lib/shortcuts";
import { fixWebKitDeadKeys } from "@/shared/lib/terminal-dead-keys";
import { getXtermTheme } from "@/shared/lib/theme/xterm-theme";
import { cn } from "@/shared/lib/utils";
import { useAIStore, type ChatSession } from "@/shared/stores/ai";
import { useSettingsStore } from "@/shared/stores/settings";
import { useTerminalStore } from "@/shared/stores/terminal";
import { useTheme } from "@/theme";
import { useReducedMotion } from "@/theme/useReducedMotion";
import { loadRenderAddons } from "@/features/terminal/terminalAddons";
import { createOutputWriter } from "@/features/terminal/cursorQueries";

import { sessionCwd } from "../worktree/cwd";
import { quoteShellPath } from "./buffer";
import { terminalLaunchCommand } from "./cliAttention";
import { handleMacCliKey } from "./cliKeymap";
import { fitEndedTerminal } from "./endedTerminal";
import {
  ensureTerminal,
  getTerminalEntryStatus,
  getTerminalReplay,
  getTerminalSize,
  getTerminalStatus,
  noteTerminalCliSession,
  redrawTerminal,
  resizeTerminal,
  restartTerminal,
  subscribeTerminalOutput,
  writeTerminal,
} from "./runner";
import { EndedBar } from "./EndedBar";
import {
  pathLinkProvider,
  urlLinkHandler,
  hyperlinkHandler,
} from "@/features/terminal/lib/terminalLinkProvider";
import { isPaneShortcut } from "../panes/paneCommands";
import { cliStartCommand, resumableCliSession } from "./resume";
import { isShellSession, SHELL_TITLE } from "./shell";
import { isSizeJump } from "./sizeJump";
import { useTerminalStatus } from "./useTerminalStatus";

interface TerminalPaneProps {
  session: ChatSession;
}

export function TerminalPane({ session }: TerminalPaneProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const fontSize = useTerminalStore((s) => s.fontSize);
  const fontFamily = useTerminalStore((s) => s.fontFamily);
  const fontId = useTerminalStore((s) => s.fontId);
  const scrollback = useTerminalStore((s) => s.scrollback);
  const terminalFontFamily = fontId || fontFamily;
  const { themeId, resolvedMode, terminalThemeId } = useTheme();
  const cliManifests = useAIStore((state) => state.cliManifests);
  const manifest = session.cliProviderId
    ? cliManifests.find((item) => item.id === session.cliProviderId)
    : undefined;
  const shellSession = isShellSession(session);
  const terminalStatus = useTerminalStatus(session.id);
  const ended = terminalStatus.status !== "running";
  const endedRef = useRef(ended);
  endedRef.current = ended;
  const [restartKey, setRestartKey] = useState(0);
  // A restart from the ended bar may ask for a new conversation instead of the old one.
  const freshStartRef = useRef(false);
  const restart = (resume: boolean) => {
    freshStartRef.current = !resume;
    restartTerminal(session.id);
    setRestartKey((key) => key + 1);
  };
  const restartRef = useRef(restart);
  restartRef.current = restart;
  // The shell is read once at start; changing the setting applies to the next shell pane.
  const shellPath = useSettingsStore((state) => state.terminal.shell);
  const shellRef = useRef(shellPath);
  const command = shellSession
    ? SHELL_TITLE
    : manifest
      ? terminalLaunchCommand(manifest.id, manifest.command)
      : "";
  const workEnvironments = useAIStore((state) => state.workEnvironments);
  const cwd = sessionCwd(session, workEnvironments, session.rootPath);
  const [dropActive, setDropActive] = useState(false);
  const dictateBinding = useSettingsStore((state) =>
    state.ai.voiceInput ? state.shortcuts["voice.holdToDictate"] : null,
  );
  const dictateBindingRef = useRef(dictateBinding);
  dictateBindingRef.current = dictateBinding;
  const reducedMotion = useReducedMotion();
  const blinkSetting = useSettingsStore((state) => state.terminal.cursorBlink);
  const cursorBlink = blinkSetting && !reducedMotion;
  const cursorBlinkRef = useRef(cursorBlink);
  cursorBlinkRef.current = cursorBlink;

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !command) return;

    let disposed = false;
    let resizeObserver: ResizeObserver | null = null;
    let resizeTimer: ReturnType<typeof setTimeout> | null = null;

    const term = new XTerm({
      fontSize,
      fontFamily: `${terminalFontFamily}, Consolas, Courier New, monospace`,
      cursorBlink: cursorBlinkRef.current,
      cursorStyle: "block",
      convertEol: true,
      scrollback,
      theme: getXtermTheme(),
      allowProposedApi: true,
      linkHandler: hyperlinkHandler((url) => void invoke("open_external_url", { url })),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(
      new WebLinksAddon(urlLinkHandler((url) => void invoke("open_external_url", { url }))),
    );
    term.registerLinkProvider(pathLinkProvider(term, () => cwd));
    term.open(container);
    loadRenderAddons(term);
    const removeDeadKeyFix = fixWebKitDeadKeys(term, container);
    const isMac = getIsMac();
    // The hold-to-dictate key belongs to dictation, so xterm must not type it.
    const repaint = () => {
      if (getTerminalStatus(session.id).status !== "running") return;
      void redrawTerminal(session.id, term.cols, term.rows);
    };
    term.attachCustomKeyEventHandler((event) => {
      if (matchShortcut(event, dictateBindingRef.current)) return false;
      const send = (data: string) => void writeTerminal(session.id, data);
      // Terminal.app's keys come before the pane keys, so ⌘K clears instead of leaving the pane.
      if (isMac && handleMacCliKey(term, event, send, repaint)) return false;
      return !isPaneShortcut(event);
    });
    termRef.current = term;

    const refit = () => {
      const size = getTerminalSize(session.id);
      if (size && getTerminalStatus(session.id).status !== "running") {
        fitEndedTerminal(term, fit, fontSize, size.cols);
        return;
      }
      fit.fit();
    };

    const writeOutput = createOutputWriter(term, (data) => void writeTerminal(session.id, data));
    const replay = getTerminalReplay(session.id);
    const drawnSize = getTerminalSize(session.id);
    let replaying = replay.length > 0;
    // New output waits for the replay, which needs several steps when the size changed in between.
    const held: string[] = [];
    const unsubOutput = subscribeTerminalOutput(session.id, (data) => {
      if (replaying) held.push(data);
      else writeOutput(data);
    });
    const dataDisposable = term.onData((data) => {
      // An ended program reads no input; Enter starts it again, going on with its conversation.
      if (endedRef.current) {
        if (data === "\r") restartRef.current(true);
        return;
      }
      void writeTerminal(session.id, data);
    });

    // Output only lands in the right places at the size it was drawn for, and xterm parses it later.
    const showReplay = (index: number) => {
      const size = replay[index]?.size ?? drawnSize;
      if (size) term.resize(size.cols, size.rows);
      if (index < replay.length) {
        writeOutput(replay[index].data, () => {
          if (!disposed) showReplay(index + 1);
        });
        return;
      }
      replaying = false;
      for (const data of held) writeOutput(data);
      refit();
      if (term.cols <= 0 || term.rows <= 0) return;
      // Replayed output of a reattached session is only partial frames, so let the program repaint.
      void redrawTerminal(session.id, term.cols, term.rows);
    };

    if (replaying) showReplay(0);
    else fit.fit();
    const initialSize = replaying && drawnSize ? drawnSize : { cols: term.cols, rows: term.rows };
    const startTerminal = (startCommand: string) =>
      ensureTerminal(session.id, {
        command: startCommand,
        shell: shellSession ? shellRef.current : undefined,
        cwd,
        account:
          manifest && session.cliAccountDir
            ? { providerId: manifest.id, configDir: session.cliAccountDir }
            : null,
        cols: initialSize.cols,
        rows: initialSize.rows,
      });
    // A terminal of an earlier run goes on with its conversation instead of starting a new one.
    const fresh = freshStartRef.current;
    freshStartRef.current = false;
    if (manifest && getTerminalEntryStatus(session.id) === null) {
      void cliStartCommand(session, command, fresh).then((start) => {
        if (disposed) return;
        if (start.cliSessionId) noteTerminalCliSession(session.id, start.cliSessionId);
        void startTerminal(start.command);
      });
    } else {
      void startTerminal(command);
    }

    resizeObserver = new ResizeObserver(([entry]) => {
      if (resizeTimer) clearTimeout(resizeTimer);
      const resize = () => {
        resizeTimer = null;
        if (replaying) return;
        refit();
        if (term.cols > 0 && term.rows > 0) {
          void resizeTerminal(session.id, term.cols, term.rows);
        }
      };
      // Zooming a pane jumps its size; refit at once so the CLI redraws while the zoom plays.
      const { width, height } = entry.contentRect;
      if (isSizeJump(term.element?.getBoundingClientRect(), width, height)) resize();
      else resizeTimer = setTimeout(resize, 120);
    });
    if (!disposed) resizeObserver.observe(container);

    requestAnimationFrame(() => {
      if (disposed || replay.length > 0) return;
      fit.fit();
      if (term.cols > 0 && term.rows > 0) void resizeTerminal(session.id, term.cols, term.rows);
    });

    return () => {
      disposed = true;
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeObserver?.disconnect();
      unsubOutput();
      dataDisposable.dispose();
      removeDeadKeyFix();
      term.dispose();
      termRef.current = null;
    };
  }, [session.id, command, cwd, fontSize, terminalFontFamily, scrollback, restartKey]);

  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    const frame = requestAnimationFrame(() => {
      if (!termRef.current) return;
      termRef.current.options.theme = getXtermTheme();
      termRef.current.refresh(0, termRef.current.rows - 1);
    });
    return () => cancelAnimationFrame(frame);
  }, [themeId, resolvedMode, terminalThemeId]);

  useEffect(() => {
    if (termRef.current) termRef.current.options.cursorBlink = cursorBlink;
  }, [cursorBlink]);

  return (
    <div
      className="relative h-full w-full bg-terminal-bg p-2"
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes(PRAGMA_PATH_MIME)) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = "copy";
        setDropActive(true);
      }}
      onDragLeave={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        setDropActive(false);
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes(PRAGMA_PATH_MIME)) return;
        event.preventDefault();
        event.stopPropagation();
        setDropActive(false);
        const path = event.dataTransfer.getData(PRAGMA_PATH_MIME);
        if (path) void writeTerminal(session.id, quoteShellPath(path));
      }}
    >
      {dropActive && (
        <div
          className="pointer-events-none absolute inset-1 z-10 rounded-md border-2 border-primary bg-primary/10"
          aria-hidden="true"
        />
      )}
      <div
        ref={containerRef}
        className={cn(
          "h-full w-full overflow-hidden",
          ended && "overflow-x-auto overflow-y-hidden",
        )}
      />
      {ended && command && (
        <EndedBar
          name={shellSession ? SHELL_TITLE : (manifest?.name ?? "The program")}
          exitCode={terminalStatus.exitCode}
          canResume={resumableCliSession(session) !== null}
          onResume={() => restart(true)}
          onRestart={() => restart(false)}
        />
      )}
    </div>
  );
}
