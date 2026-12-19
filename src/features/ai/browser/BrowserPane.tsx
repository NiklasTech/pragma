"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowClockwise,
  ArrowLeft,
  ArrowRight,
  ArrowSquareOut,
  Broadcast,
  Browser,
  ProhibitInset,
  Terminal,
} from "@phosphor-icons/react";
import { toast } from "sonner";

import { LiveServerMenu } from "@/features/live-server/LiveServerMenu";
import { serverOfUrl } from "@/features/live-server/pageUrl";
import { useLiveServersStore } from "@/features/live-server/store";
import { Button } from "@/shared/components/ui/button";
import { IconButton } from "@/shared/components/ui/icon-button";
import { Input } from "@/shared/components/ui/input";

import { ConsoleDrawer } from "./ConsoleDrawer";
import { DeviceMenu } from "./DeviceMenu";
import { useFramePolicy } from "./framePolicy";
import { browserFrame, registerBrowserFrame } from "./frames";
import { DEFAULT_VIEW, frameSize } from "./frameSize";
import { currentUrl, useBrowserHistoryStore } from "./history";
import { restorePage, useSavedPagesStore } from "./savedPages";
import { NativeBrowserView } from "./NativeBrowserView";
import { parseBrowserUrl } from "./url";
import { useFrameConsole } from "./useFrameConsole";
import { errorText } from "@/shared/lib/errorText";
import { cn } from "@/shared/lib/utils";

const IFRAME_SANDBOX = "allow-scripts allow-same-origin allow-forms allow-modals";

/** The address the capture script in the pane's page reports; anything else yields null. */
function readLocation(data: unknown): { url: string; replace: boolean } | null {
  if (typeof data !== "object" || data === null) return null;
  const message = data as Record<string, unknown>;
  if (message.type !== "pragma:browser-location" || typeof message.url !== "string") return null;
  if (!/^https?:/.test(message.url)) return null;
  return { url: message.url, replace: message.replace === true };
}

export function BrowserPane({
  leafId,
  actions,
}: {
  leafId: string;
  /** Buttons of the surrounding panel, at the end of the toolbar. */
  actions?: ReactNode;
}) {
  const history = useBrowserHistoryStore((state) => state.byLeaf[leafId]);
  const navigate = useBrowserHistoryStore((state) => state.navigate);
  const back = useBrowserHistoryStore((state) => state.back);
  const forward = useBrowserHistoryStore((state) => state.forward);
  const reload = useBrowserHistoryStore((state) => state.reload);
  const visit = useBrowserHistoryStore((state) => state.visit);

  const url = currentUrl(history);
  const frameRef = useCallback(
    (frame: HTMLIFrameElement | null) => registerBrowserFrame(leafId, frame),
    [leafId],
  );
  const [draft, setDraft] = useState(url ?? "");
  const [error, setError] = useState<string | null>(null);
  const [nativeError, setNativeError] = useState<string | null>(null);
  const loadedUrl = history?.frame.url ?? null;
  const framePolicy = useFramePolicy(loadedUrl);
  const [view, setView] = useState(DEFAULT_VIEW);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const reportedWindow = useRef<MessageEventSource | null>(null);
  const [stage, setStage] = useState({ width: 0, height: 0 });
  const size = frameSize(stage, view);
  const server = useLiveServersStore((state) => (url ? serverOfUrl(state.servers, url) : null));

  const liveRoot = server?.root ?? null;

  useEffect(() => void restorePage(leafId), [leafId]);

  useEffect(() => {
    if (!url) return;
    const { byLeaf, save } = useSavedPagesStore.getState();
    const before = byLeaf[leafId];
    // A live server that was stopped still belongs to its page.
    const known = before?.url === url ? before.liveRoot : null;
    save(leafId, { url, liveRoot: liveRoot ?? known });
  }, [leafId, url, liveRoot]);

  useEffect(() => {
    const element = stageRef.current;
    if (!element) return;
    const observer = new ResizeObserver(() =>
      setStage({ width: element.clientWidth, height: element.clientHeight }),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source === null || event.source !== browserFrame(leafId)?.contentWindow) return;
      const location = readLocation(event.data);
      if (!location) return;
      // The first address of a frame is where the asked one led, so it takes its place.
      const first = reportedWindow.current !== event.source;
      reportedWindow.current = event.source;
      visit(leafId, location.url, location.replace || first);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [leafId, visit]);

  useEffect(() => {
    setDraft(url ?? "");
    setError(null);
    setNativeError(null);
  }, [url]);

  // Sites that refuse framing open in a native webview, which frame rules do not apply to.
  const native = loadedUrl !== null && framePolicy?.blocked === true && nativeError === null;
  const entries = useFrameConsole(leafId, loadedUrl !== null && framePolicy?.blocked !== true);
  const errors = entries.filter((entry) => entry.level === "error" || entry.level === "network");

  const canGoBack = history !== undefined && history.index > 0;
  const canGoForward = history !== undefined && history.index < history.entries.length - 1;

  const openExternally = () => {
    if (!url) return;
    invoke("open_external_url", { url }).catch((err: unknown) => toast.error(errorText(err)));
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = parseBrowserUrl(draft);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    setError(null);
    navigate(leafId, parsed.url);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <form
        onSubmit={handleSubmit}
        className="flex shrink-0 items-center gap-1 border-b border-border-subtle px-1.5 py-1"
      >
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={() => back(leafId)}
          disabled={!canGoBack}
          aria-label="Back"
          title="Back"
        >
          <ArrowLeft size={13} />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={() => forward(leafId)}
          disabled={!canGoForward}
          aria-label="Forward"
          title="Forward"
        >
          <ArrowRight size={13} />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={() => reload(leafId)}
          disabled={url === null}
          aria-label="Reload"
          title="Reload"
        >
          <ArrowClockwise size={13} />
        </Button>
        <Input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="http://localhost:5173"
          aria-label="URL"
          aria-invalid={error !== null}
          autoFocus={url === null}
          spellCheck={false}
          className="h-7 min-w-16 flex-1 font-mono text-ui-xs"
        />
        {url && !native && (
          <>
            <DeviceMenu view={view} onChange={setView} />
            <IconButton
              type="button"
              icon={Terminal}
              size="sm"
              label={
                errors.length > 0
                  ? `Console, ${errors.length} ${errors.length === 1 ? "error" : "errors"}`
                  : "Console"
              }
              aria-pressed={consoleOpen}
              className={
                errors.length > 0
                  ? "text-status-error"
                  : consoleOpen
                    ? "bg-bg-active text-fg-default"
                    : undefined
              }
              onClick={() => setConsoleOpen((open) => !open)}
            />
          </>
        )}
        {url && !server && (
          <IconButton
            type="button"
            icon={ArrowSquareOut}
            size="sm"
            label="Open in system browser"
            onClick={openExternally}
          />
        )}
        {server && (
          <LiveServerMenu
            server={server}
            pageUrl={url}
            trigger={
              <IconButton
                type="button"
                icon={Broadcast}
                size="sm"
                label={`Live server on port ${server.port}`}
                className={server.networkUrl ? "text-status-warning" : "text-status-success"}
              />
            }
          />
        )}
        {actions}
      </form>
      {error && (
        <p role="alert" className="shrink-0 px-3 py-1 text-ui-xs text-status-error">
          {error}
        </p>
      )}
      <div
        ref={stageRef}
        className={cn(
          "relative min-h-0 flex-1 overflow-hidden",
          view.deviceId && !native ? "bg-bg-hover" : "bg-white",
        )}
      >
        {loadedUrl && native && (
          <NativeBrowserView
            key={history?.frame.token}
            leafId={leafId}
            url={loadedUrl}
            onError={setNativeError}
          />
        )}
        {url && framePolicy?.blocked && nativeError !== null && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-bg-root px-6 text-center">
            <ProhibitInset size={28} className="text-fg-subtle" />
            <div className="flex flex-col gap-1">
              <span className="text-ui-sm font-medium text-fg-default">
                This site does not allow being shown inside Pragma
              </span>
              {framePolicy.reason && (
                <span className="font-mono text-ui-xs text-fg-muted">{framePolicy.reason}</span>
              )}
              <span className="text-ui-xs text-fg-muted">{nativeError}</span>
            </div>
            <Button variant="outline" size="sm" onClick={openExternally}>
              <ArrowSquareOut size={13} />
              Open in system browser
            </Button>
          </div>
        )}
        {native ? null : loadedUrl ? (
          <iframe
            key={history?.frame.token}
            ref={frameRef}
            title={loadedUrl}
            src={loadedUrl}
            sandbox={IFRAME_SANDBOX}
            className="absolute border-0 bg-white"
            style={{
              width: size.width,
              height: size.height,
              left: Math.max(0, (stage.width - size.width * size.scale) / 2),
              top: 0,
              transform: size.scale === 1 ? undefined : `scale(${size.scale})`,
              transformOrigin: "top left",
            }}
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 bg-bg-root text-ui-sm text-fg-muted">
            <Browser size={28} className="text-fg-subtle" />
            <span>Open a local URL</span>
          </div>
        )}
      </div>
      {consoleOpen && !native && (
        <ConsoleDrawer entries={entries} onClose={() => setConsoleOpen(false)} />
      )}
    </div>
  );
}
