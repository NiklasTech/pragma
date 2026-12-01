"use client";

import { useShallow } from "zustand/react/shallow";
import { useEditorStore } from "@/shared/stores/editor";
import { useFileExplorerStore } from "@/shared/stores/fileExplorer";
import { MarkdownDocument } from "@/features/editor/preview/document/MarkdownDocument";
import { usePreviewUrl } from "@/features/editor/preview/document/previewUrl";

export default function MarkdownPanel() {
  const { tabs, activeTabId } = useEditorStore(
    useShallow((s) => ({ tabs: s.tabs, activeTabId: s.activeTabId })),
  );
  const rootPath = useFileExplorerStore((s) => s.rootPath);
  const activeTab = tabs.find((t) => t.id === activeTabId);
  const file = activeTab?.kind === "file" ? activeTab : null;
  const url = usePreviewUrl(file?.path ?? null, rootPath);

  return (
    <div className="flex h-full w-full flex-col">
      <div className="flex h-tab shrink-0 items-center border-b border-border px-3 text-ui-xs text-fg-muted">
        <span className="truncate">{file?.name ?? "No file open"}</span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {file ? (
          <MarkdownDocument source={file.content} documentUrl={url} />
        ) : (
          <div className="flex h-full items-center justify-center text-ui-sm text-fg-muted">
            Open a Markdown file to preview it.
          </div>
        )}
      </div>
    </div>
  );
}
