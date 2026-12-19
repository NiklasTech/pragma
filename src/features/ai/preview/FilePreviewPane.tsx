import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";
import { ArrowClockwise, ArrowSquareOut, PencilSimple } from "@phosphor-icons/react";

import { Button } from "@/shared/components/ui/button";
import { unlistenQuietly } from "@/shared/lib/unlisten";
import { openFileAtLine } from "@/features/ai/components/openWorkspaceFile";
import { HtmlPage } from "@/features/editor/preview/document/HtmlPage";
import { MarkdownViewer } from "@/features/editor/preview/document/MarkdownViewer";
import { usePreviewUrl } from "@/features/editor/preview/document/previewUrl";

import { openAgentPreview } from "./open";

const PREVIEWABLE = /\.(md|mdx|markdown|html?)$/i;

/** The file's text, read again whenever it changes on disk. */
function useFileText(path: string, enabled: boolean): string | null {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    const read = () =>
      void invoke<{ content: string }>("read_text_file", { path })
        .then((result) => {
          if (current) setText(result.content);
        })
        .catch(() => {
          if (current) setText(null);
        });
    read();
    let unlisten: (() => void) | null = null;
    void listen<{ paths: string[] }>("workspace-fs-changed", (event) => {
      if (event.payload.paths.includes(path)) read();
    }).then((stop) => {
      if (!current) void unlistenQuietly(stop);
      else unlisten = stop;
    });
    return () => {
      current = false;
      void unlistenQuietly(unlisten);
    };
  }, [path, enabled]);
  return text;
}

function relativeTo(path: string, rootPath: string): string {
  return path.startsWith(`${rootPath}/`) ? path.slice(rootPath.length + 1) : path;
}

/** A pane beside the agents that shows a Markdown or HTML file live while it is written. */
export function FilePreviewPane({ path, rootPath }: { path: string; rootPath: string }) {
  const html = /\.html?$/i.test(path);
  const url = usePreviewUrl(path, rootPath);
  const text = useFileText(path, !html);
  const [reloadKey, setReloadKey] = useState(0);

  const title = (
    <span className="min-w-0 truncate font-mono text-ui-2xs text-fg-muted" title={path}>
      {relativeTo(path, rootPath)}
    </span>
  );
  const openInEditor = (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label="Open in editor"
      title="Open in editor"
      onClick={() => void openFileAtLine(path, null)}
    >
      <PencilSimple size={12} />
    </Button>
  );

  if (!html && text !== null) {
    return (
      <div className="h-full w-full bg-bg-root">
        <MarkdownViewer
          path={path}
          source={text}
          documentUrl={url}
          title={title}
          actions={openInEditor}
          onOpenFile={(file) => {
            if (PREVIEWABLE.test(file)) openAgentPreview(rootPath, file, true);
            else void openFileAtLine(file, null);
          }}
        />
      </div>
    );
  }

  return (
    <div className="flex h-full w-full flex-col bg-bg-root">
      <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-border-subtle px-3">
        {title}
        <div className="flex shrink-0 items-center gap-0.5">
          {html && (
            <>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Reload"
                title="Reload"
                onClick={() => setReloadKey((key) => key + 1)}
              >
                <ArrowClockwise size={12} />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Open in browser"
                title="Open in browser"
                disabled={!url}
                onClick={() => url && void invoke("open_external_url", { url })}
              >
                <ArrowSquareOut size={12} />
              </Button>
            </>
          )}
          {openInEditor}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {html ? (
          url && <HtmlPage url={url} path={path} reloadKey={reloadKey} />
        ) : (
          <div className="flex h-full items-center justify-center text-ui-sm text-fg-muted">
            The file cannot be read yet.
          </div>
        )}
      </div>
    </div>
  );
}
