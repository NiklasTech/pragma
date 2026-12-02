import { useEffect, type Dispatch, type RefObject, type SetStateAction } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { invoke } from "@tauri-apps/api/core";
import {
  useTerminalStore,
  type TerminalSession as TerminalSessionType,
} from "@/shared/stores/terminal";
import { useFileExplorerStore } from "@/shared/stores/fileExplorer";
import { useOpenRepositoriesStore } from "@/shared/stores/openRepositories";
import { useSettingsStore } from "@/shared/stores/settings";
import { getXtermTheme } from "@/shared/lib/theme/xterm-theme";
import { fixWebKitDeadKeys } from "@/shared/lib/terminal-dead-keys";
import { safePtyInvoke } from "../safePtyInvoke";
import { registerTerminalOutput } from "../terminalOutput";
import { loadRenderAddons, passAppShortcuts } from "../terminalAddons";
import { terminalEnvFor } from "../terminalEnv";
import { terminalEnvRoot } from "../terminalRepository";
import { takeTerminalScrollback } from "../terminalScrollback";
import { createOutputWriter } from "../cursorQueries";
import { attachPtyOutput, ensurePtyOutputListener, releasePtyOutput, startPty } from "../ptyOutput";
import { replayWithoutReplies } from "../replayOutput";
import { forceTerminalRedraw } from "@/shared/lib/terminalRedraw";
import {
  pathLinkProvider,
  urlLinkHandler,
  hyperlinkHandler,
} from "@/features/terminal/lib/terminalLinkProvider";
import { TAB_SELECT_SHORTCUTS } from "@/shared/lib/shortcuts";
import { isMotionReduced } from "@/theme/useReducedMotion";

interface TerminalSetupOptions {
  session: TerminalSessionType;
  containerRef: RefObject<HTMLDivElement | null>;
  termRef: RefObject<XTerm | null>;
  fitRef: RefObject<FitAddon | null>;
  ptyIdRef: RefObject<string | null>;
  pendingDa1Ref: RefObject<boolean>;
  lastOutputRef: RefObject<string>;
  lastActivityMarkRef: RefObject<number>;
  setTermState: Dispatch<SetStateAction<XTerm | null>>;
  setShowScrollDown: Dispatch<SetStateAction<boolean>>;
  fontSize: number;
  terminalFontFamily: string;
  scrollback: number;
  lineHeight: number;
}

// Creates the xterm instance, spawns or attaches the PTY and keeps both sized together.
export function useTerminalSetup({
  session,
  containerRef,
  termRef,
  fitRef,
  ptyIdRef,
  pendingDa1Ref,
  lastOutputRef,
  lastActivityMarkRef,
  setTermState,
  setShowScrollDown,
  fontSize,
  terminalFontFamily,
  scrollback,
  lineHeight,
}: TerminalSetupOptions) {
  useEffect(() => {
    let disposed = false;
    let detachOutput: (() => void) | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let resizeTimer: ReturnType<typeof setTimeout> | null = null;
    let da1Handler: { dispose: () => void } | null = null;
    let scrollHandler: { dispose: () => void } | null = null;
    let removeDeadKeyFix: (() => void) | null = null;
    let unregisterOutput: (() => void) | null = null;

    async function setup() {
      if (!containerRef.current) return;

      // Don't block shell spawn on font loading; cap the initial wait at 300ms.
      const fontsReady = document.fonts?.ready;
      if (fontsReady) {
        await Promise.race([fontsReady, new Promise<void>((resolve) => setTimeout(resolve, 300))]);
      }
      if (disposed) return;

      const { cursorStyle, cursorBlink } = useSettingsStore.getState().terminal;
      const t = new XTerm({
        fontSize,
        fontFamily: `${terminalFontFamily}, Consolas, Courier New, monospace`,
        lineHeight,
        cursorBlink: cursorBlink && !isMotionReduced(),
        cursorStyle,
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
      passAppShortcuts(t, [
        "search.find",
        "terminal.previousCommand",
        "terminal.nextCommand",
        "view.focusCommandLine",
        ...TAB_SELECT_SHORTCUTS,
      ]);
      removeDeadKeyFix = fixWebKitDeadKeys(t, containerRef.current);
      termRef.current = t;
      unregisterOutput = registerTerminalOutput(session.id, t);
      setTermState(t);
      ptyIdRef.current = session.ptyId ?? null;
      const reattached = Boolean(session.ptyId);
      const restored = session.ptyId ? null : takeTerminalScrollback(session.id);
      if (restored) t.write(`${restored}\n`);

      da1Handler = t.parser.registerCsiHandler({ final: "c" }, (params) => {
        // DA1: CSI c or CSI 0 c
        if (params.length > 0 && params[0] !== 0) return false;
        if (t.options.disableStdin) return true;

        const ptyId = ptyIdRef.current;
        if (ptyId) {
          safePtyInvoke(invoke("write_pty", { id: ptyId, data: "\x1b[?1;2c" }));
        } else {
          pendingDa1Ref.current = true;
        }
        return true;
      });

      scrollHandler = t.onScroll(() => {
        setShowScrollDown(t.buffer.active.viewportY < t.buffer.active.baseY);
      });

      const writeToTerminal = createOutputWriter(t, (data) => {
        if (ptyIdRef.current) safePtyInvoke(invoke("write_pty", { id: ptyIdRef.current, data }));
      });
      const writeOutput = (data: string) => {
        writeToTerminal(data);
        lastOutputRef.current = (lastOutputRef.current + data).slice(-1000);
        const now = Date.now();
        if (now - lastActivityMarkRef.current > 500) {
          lastActivityMarkRef.current = now;
          useTerminalStore.getState().markActivity(session.id);
        }
      };

      // A remounted terminal (after switching to the Agents view) replays what its shell printed.
      const attachOutput = (ptyId: string) => {
        detachOutput = attachPtyOutput(
          ptyId,
          (replay) => {
            if (reattached) replayWithoutReplies(t, replay);
            else writeToTerminal(replay);
            lastOutputRef.current = replay.slice(-1000);
          },
          writeOutput,
        );
      };

      await ensurePtyOutputListener();
      if (disposed || !containerRef.current) return;

      fit.fit();
      if (session.ptyId) attachOutput(session.ptyId);

      // Refit once fonts have actually loaded so cell measurements are correct.
      void fontsReady?.then(() => {
        if (disposed || !termRef.current || !fitRef.current) return;
        fitRef.current.fit();
        const { cols, rows } = termRef.current;
        if (ptyIdRef.current && cols > 0 && rows > 0) {
          safePtyInvoke(invoke("resize_pty", { id: ptyIdRef.current, rows, cols }));
        }
      });

      if (!session.ptyId) {
        const { cols, rows } = t;
        try {
          const ptyId = await startPty(() => {
            if (session.command) {
              return invoke<string>("create_pty_command", {
                command: session.command,
                cwd: session.cwd ?? null,
                cols: Math.max(cols, 10),
                rows: Math.max(rows, 2),
              });
            }
            const shellArg = session.shell?.trim().length ? session.shell : undefined;
            return invoke<string>("create_pty", {
              shell: shellArg,
              cwd: session.cwd ?? null,
              cols: Math.max(cols, 10),
              rows: Math.max(rows, 2),
              env: terminalEnvFor(
                terminalEnvRoot(
                  session,
                  useOpenRepositoriesStore.getState().paths,
                  useFileExplorerStore.getState().rootPath,
                ),
              ),
            });
          });
          if (disposed) {
            safePtyInvoke(invoke("kill_pty", { id: ptyId }));
            releasePtyOutput(ptyId);
            return;
          }
          ptyIdRef.current = ptyId;
          attachOutput(ptyId);
          useTerminalStore.getState().attachPty(session.id, ptyId);

          if (pendingDa1Ref.current) {
            pendingDa1Ref.current = false;
            safePtyInvoke(invoke("write_pty", { id: ptyId, data: "\x1b[?1;2c" }));
          }
        } catch (err) {
          t.writeln(`\r\nFailed to start shell: ${String(err)}`);
          return;
        }
      }

      const { cols: fitCols, rows: fitRows } = t;
      if (fitCols > 0 && fitRows > 0 && ptyIdRef.current) {
        safePtyInvoke(
          invoke("resize_pty", {
            id: ptyIdRef.current,
            rows: fitRows,
            cols: fitCols,
          }),
        );
      }

      resizeObserver = new ResizeObserver(() => {
        if (resizeTimer) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
          resizeTimer = null;
          fit.fit();
          const { cols: newCols, rows: newRows } = t;
          if (newCols > 0 && newRows > 0 && ptyIdRef.current) {
            safePtyInvoke(
              invoke("resize_pty", {
                id: ptyIdRef.current,
                rows: newRows,
                cols: newCols,
              }),
            );
          }
        }, 120);
      });
      if (disposed || !containerRef.current) return;
      resizeObserver.observe(containerRef.current);

      requestAnimationFrame(() => {
        fit.fit();
        const { cols: rafCols, rows: rafRows } = t;
        if (rafCols > 0 && rafRows > 0 && ptyIdRef.current) {
          safePtyInvoke(
            invoke("resize_pty", { id: ptyIdRef.current, rows: rafRows, cols: rafCols }),
          );
        }
      });
      setTimeout(() => {
        fit.fit();
        const { cols: toCols, rows: toRows } = t;
        const id = ptyIdRef.current;
        if (toCols > 0 && toRows > 0 && id) {
          // A remounted terminal only replays partial frames, so let full-screen programs repaint.
          if (reattached) {
            safePtyInvoke(
              forceTerminalRedraw(
                (cols, rows) => invoke("resize_pty", { id, rows, cols }),
                toCols,
                toRows,
              ),
            );
          } else {
            safePtyInvoke(invoke("resize_pty", { id, rows: toRows, cols: toCols }));
          }
        }
      }, 100);
    }

    void setup();

    return () => {
      disposed = true;
      if (resizeTimer) clearTimeout(resizeTimer);
      detachOutput?.();
      const ptyId = ptyIdRef.current;
      // Keep the output while the session lives on; drop it once the session or its shell is gone.
      if (ptyId && !useTerminalStore.getState().sessions.some((s) => s.ptyId === ptyId)) {
        releasePtyOutput(ptyId);
      }
      resizeObserver?.disconnect();
      da1Handler?.dispose();
      scrollHandler?.dispose();
      removeDeadKeyFix?.();
      unregisterOutput?.();
      termRef.current?.dispose();
      termRef.current = null;
      fitRef.current = null;
      ptyIdRef.current = null;
      pendingDa1Ref.current = false;
    };
  }, [
    session.command,
    session.shell,
    session.cwd,
    fontSize,
    terminalFontFamily,
    scrollback,
    lineHeight,
    session.id,
  ]);
}
