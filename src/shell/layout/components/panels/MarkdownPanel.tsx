"use client";

import { useShallow } from "zustand/react/shallow";
import { useEditorStore } from "@/shared/stores/editor";
import { useFileExplorerStore } from "@/shared/stores/fileExplorer";
import { MarkdownViewer } from "@/features/editor/preview/document/MarkdownViewer";
import { usePreviewUrl } from "@/features/editor/preview/document/previewUrl";

export default function MarkdownPanel() {
  const { tabs, activeTabId } = useEditorStore(
    useShallow((s) => ({ tabs: s.tabs, activeTabId: s.activeTabId })),
  );
  const rootPath = useFileExplorerStore((s) => s.rootPath);
  const activeTab = tabs.find((t) => t.id === activeTabId);
  const file = activeTab?.kind === "file" ? activeTab : null;
  const url = usePreviewUrl(file?.path ?? null, rootPath);

  if (!file) {
    return (
      <div className="flex h-full items-center justify-center text-ui-sm text-fg-muted">
        Open a Markdown file to preview it.
      </div>
    );
  }
  return (
    <MarkdownViewer
      path={file.path}
      source={file.content}
      documentUrl={url}
      title={<span className="truncate">{file.name}</span>}
    />
  );
}
