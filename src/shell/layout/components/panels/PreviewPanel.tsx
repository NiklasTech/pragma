"use client";

import { useShallow } from "zustand/react/shallow";
import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowClockwise,
  ArrowSquareOut,
  Cards,
  Check,
  Code,
  Copy,
  Eye,
  File,
  FileHtml,
  FileText,
  SquareSplitHorizontal,
  X,
} from "@phosphor-icons/react";
import { Button } from "@/shared/components/ui/button";
import { IconButton } from "@/shared/components/ui/icon-button";
import { useEditorStore } from "@/shared/stores/editor";
import { useFileExplorerStore } from "@/shared/stores/fileExplorer";
import { HtmlPage } from "@/features/editor/preview/document/HtmlPage";
import { MarkdownViewer } from "@/features/editor/preview/document/MarkdownViewer";
import { usePreviewUrl } from "@/features/editor/preview/document/previewUrl";

import { closeDockedPreview, dockPreview, floatPreview } from "../../previewPlacement";
import { useLayoutStore } from "../../store";
import { findPanelByKind } from "../../tree/operations";

function isMarkdownFile(name: string): boolean {
  return /\.(md|mdx|markdown)$/i.test(name);
}

function isHtmlFile(name: string): boolean {
  return /\.html?$/i.test(name);
}

/** Docks or floats the preview; docked, it has no window frame, so it brings its own close. */
function PlacementButtons() {
  const docked = useLayoutStore((s) => findPanelByKind(s.root, "preview") !== null);
  const canDock = useLayoutStore(
    (s) =>
      findPanelByKind(s.root, "editor") !== null &&
      s.floating.some((window) => !window.external && findPanelByKind(window.child, "preview")),
  );
  if (docked) {
    return (
      <>
        <IconButton icon={Cards} size="sm" label="Show in a window" onClick={floatPreview} />
        <IconButton icon={X} size="sm" label="Close preview" onClick={closeDockedPreview} />
      </>
    );
  }
  if (!canDock) return null;
  return (
    <IconButton
      icon={SquareSplitHorizontal}
      size="sm"
      label="Show beside the editor"
      onClick={dockPreview}
    />
  );
}

export default function PreviewPanel() {
  const { tabs, activeTabId } = useEditorStore(
    useShallow((s) => ({ tabs: s.tabs, activeTabId: s.activeTabId })),
  );
  const rootPath = useFileExplorerStore((s) => s.rootPath);
  const activeTab = tabs.find((t) => t.id === activeTabId);
  const file = activeTab?.kind === "file" ? activeTab : null;
  const [showSource, setShowSource] = useState(false);
  const [copied, setCopied] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const url = usePreviewUrl(file?.path ?? null, rootPath);

  if (!file) {
    return (
      <div className="relative flex h-full flex-col items-center justify-center gap-2 text-ui-sm text-fg-muted">
        <div className="absolute top-1.5 right-3 flex gap-1">
          <PlacementButtons />
        </div>
        <File size={32} className="text-fg-subtle" />
        <span>Open a Markdown or HTML file to preview it.</span>
      </div>
    );
  }

  const markdown = isMarkdownFile(file.name);
  const html = isHtmlFile(file.name);
  const preview = (markdown || html) && !showSource;

  const copy = async () => {
    await navigator.clipboard.writeText(file.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const title = (
    <>
      {html ? <FileHtml size={14} /> : <FileText size={14} />}
      <span className="truncate text-fg-default" title={file.path}>
        {file.name}
      </span>
      {html && file.isModified && (
        <span className="shrink-0 text-fg-subtle">Shows the saved file</span>
      )}
    </>
  );
  const actions = (
    <>
      {html && preview && (
        <>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Reload"
            title="Reload"
            onClick={() => setReloadKey((k) => k + 1)}
          >
            <ArrowClockwise size={14} />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Open in browser"
            title="Open in browser"
            disabled={!url}
            onClick={() => url && void invoke("open_external_url", { url })}
          >
            <ArrowSquareOut size={14} />
          </Button>
        </>
      )}
      {(markdown || html) && (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={showSource ? "Show preview" : "Show source"}
          title={showSource ? "Show preview" : "Show source"}
          onClick={() => setShowSource((v) => !v)}
        >
          {showSource ? <Eye size={14} /> : <Code size={14} />}
        </Button>
      )}
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Copy source"
        title="Copy source"
        onClick={() => void copy()}
      >
        {copied ? <Check size={14} className="text-status-success" /> : <Copy size={14} />}
      </Button>
      <PlacementButtons />
    </>
  );

  if (markdown && preview) {
    return (
      <MarkdownViewer
        path={file.path}
        source={file.content}
        documentUrl={url}
        title={title}
        actions={actions}
      />
    );
  }

  return (
    <div className="flex h-full w-full flex-col">
      <div className="flex h-tab shrink-0 items-center justify-between gap-2 border-b border-border px-3">
        <div className="flex min-w-0 flex-1 items-center gap-2 text-ui-xs text-fg-muted">
          {title}
        </div>
        <div className="flex shrink-0 items-center gap-1">{actions}</div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {html && preview ? (
          url && <HtmlPage url={url} path={file.path} reloadKey={reloadKey} />
        ) : (
          <pre className="min-h-full p-4 font-mono text-ui-sm text-fg-default select-text">
            {file.content || "(empty file)"}
          </pre>
        )}
      </div>
    </div>
  );
}
