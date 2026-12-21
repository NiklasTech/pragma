"use client";

import { toast } from "sonner";
import { useShallow } from "zustand/react/shallow";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Cards,
  Check,
  Code,
  Copy,
  Eye,
  File,
  FileText,
  SquareSplitHorizontal,
  X,
} from "@phosphor-icons/react";
import { PanelEmptyState } from "@/shared/components/PanelEmptyState";
import { Button } from "@/shared/components/ui/button";
import { IconButton } from "@/shared/components/ui/icon-button";
import { useEditorStore } from "@/shared/stores/editor";
import { useFileExplorerStore } from "@/shared/stores/fileExplorer";
import { BrowserPane } from "@/features/ai/browser/BrowserPane";
import { useBrowserHistoryStore } from "@/features/ai/browser/history";
import { PREVIEW_LEAF, servePage } from "@/features/live-server/openLive";
import { isHtmlPath, parentOf } from "@/features/live-server/pageUrl";
import { ProjectServerStart } from "@/features/project-servers/components/ProjectServerStart";
import { needsOwnServer } from "@/features/project-servers/ownServer";
import { useProjectServers } from "@/features/project-servers/store";
import { owningRepository, useOpenRepositoriesStore } from "@/shared/stores/openRepositories";
import { errorText } from "@/shared/lib/errorText";
import { MarkdownViewer } from "@/features/editor/preview/document/MarkdownViewer";
import { usePreviewUrl } from "@/features/editor/preview/document/previewUrl";

import { closeDockedPreview, dockPreview, floatPreview } from "@/shared/layout/previewPlacement";
import { useLayoutStore } from "@/shared/layout/store";
import { findPanelByKind } from "@/shared/layout/tree/operations";

function isMarkdownFile(name: string): boolean {
  return /\.(md|mdx|markdown)$/i.test(name);
}

function openAddress(url: string): void {
  useProjectServers.getState().show(null);
  useBrowserHistoryStore.getState().navigate(PREVIEW_LEAF, url);
}

/**
 * Opens an HTML file when its tab comes up: on the live server, or with the choice of what starts
 * the project when the page needs that. Other tabs leave the page alone, so it stays in view while
 * its styles and scripts are edited.
 */
function useActivePage(path: string | null, content: string): string | null {
  const followed = useRef<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const contentRef = useRef(content);
  contentRef.current = content;

  useEffect(() => {
    if (!path || followed.current === path) return;
    followed.current = path;
    setError(null);
    if (needsOwnServer(contentRef.current)) {
      useProjectServers.getState().show({ folder: parentOf(path), page: path });
      return;
    }
    let current = true;
    servePage(path, false)
      .then((url) => {
        if (current) openAddress(url);
      })
      .catch((err: unknown) => {
        if (!current) return;
        followed.current = null;
        setError(errorText(err));
      });
    return () => {
      current = false;
    };
  }, [path]);

  return error;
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
  const url = usePreviewUrl(file?.path ?? null, rootPath);
  const pageOpen = useBrowserHistoryStore((s) => (s.byLeaf[PREVIEW_LEAF]?.index ?? -1) >= 0);
  const html = file !== null && isHtmlPath(file.name);
  const pageError = useActivePage(html ? file.path : null, html ? file.content : "");
  const repositories = useOpenRepositoriesStore((s) => s.paths);
  const target = useProjectServers((s) => s.target);
  const targetRoot = target && (owningRepository(repositories, target.folder) ?? rootPath);
  const showPlain = useCallback((page: string) => {
    servePage(page, false)
      .then(openAddress)
      .catch((err: unknown) => toast.error(errorText(err)));
  }, []);
  const markdown = file !== null && isMarkdownFile(file.name);

  if (!markdown && target && targetRoot && !showSource) {
    const { page } = target;
    return (
      <div className="relative h-full">
        <div className="absolute top-1.5 right-3 z-10 flex gap-1">
          <PlacementButtons />
        </div>
        <ProjectServerStart
          key={target.folder}
          target={target}
          rootPath={targetRoot}
          onOpen={openAddress}
          onPlain={page ? () => showPlain(page) : undefined}
        />
      </div>
    );
  }

  if (!markdown && pageOpen && !showSource) {
    return (
      <div className="flex h-full w-full flex-col">
        {html && file.isModified && (
          <p className="shrink-0 border-b border-border-subtle px-3 py-1 text-ui-xs text-fg-muted">
            {file.name} has unsaved changes. The page shows the saved file.
          </p>
        )}
        <div className="min-h-0 flex-1">
          <BrowserPane
            leafId={PREVIEW_LEAF}
            actions={
              <>
                {html && (
                  <IconButton
                    type="button"
                    icon={Code}
                    size="sm"
                    label="Show source"
                    onClick={() => setShowSource(true)}
                  />
                )}
                <PlacementButtons />
              </>
            }
          />
        </div>
      </div>
    );
  }

  if (!file) {
    return (
      <div className="relative flex h-full flex-col">
        <div className="absolute top-1.5 right-3 flex gap-1">
          <PlacementButtons />
        </div>
        <PanelEmptyState
          icon={File}
          title="Nothing to preview"
          description="Open a Markdown or HTML file, or start the project."
        >
          {rootPath && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => useProjectServers.getState().show({ folder: rootPath, page: null })}
            >
              Start the project…
            </Button>
          )}
        </PanelEmptyState>
      </div>
    );
  }

  const preview = (markdown || html) && !showSource;

  const copy = async () => {
    await navigator.clipboard.writeText(file.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const title = (
    <>
      <FileText size={14} />
      <span className="truncate text-fg-default" title={file.path}>
        {file.name}
      </span>
    </>
  );
  const actions = (
    <>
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
          <p role="status" className="p-4 text-ui-sm text-fg-muted">
            {pageError ?? "Starting the live server…"}
          </p>
        ) : (
          <pre className="min-h-full p-4 font-mono text-ui-sm text-fg-default select-text">
            {file.content || "(empty file)"}
          </pre>
        )}
      </div>
    </div>
  );
}
