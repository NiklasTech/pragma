import { Suspense, lazy } from "react";
import { useEditorStore } from "@/shared/stores/editor";
import { useSettingsStore } from "@/shared/stores/settings";
import { useAgentStore } from "@/features/agent/store";
import { useAIEditStore } from "@/shared/stores/aiEdit";
import { EditorEmptyState } from "./EditorEmptyState";
import { ReferencesView } from "./ReferencesView";
import { InlineDiff } from "./InlineDiff";
import { GitDiffTabView } from "./GitDiffTabView";
import { FileEditor } from "./FileEditor";
import { DiskChangeNotice } from "./DiskChangeNotice";
import { FilePreviewView } from "../preview/FilePreviewView";
import { GitHistoryView } from "@/features/gitHistory/GitHistoryView";

const DatabaseTabView = lazy(() =>
  import("@/features/database/components/DatabaseTabView").then((m) => ({
    default: m.DatabaseTabView,
  })),
);

interface EditorProps {
  panelId?: string;
}

export function Editor({ panelId }: EditorProps) {
  const tabs = useEditorStore((s) => s.tabs);
  const activeTabId = useEditorStore((s) => s.getPanelActiveTabId(panelId ?? null));
  const updateFileContent = useEditorStore((s) => s.updateFileContent);
  const closeTab = useEditorStore((s) => s.closeTab);
  const vimEnabled = useSettingsStore((state) => state.editor.vimMode);

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? null;

  if (!activeTab) {
    return <EditorEmptyState />;
  }

  if (activeTab.kind === "diff" && activeTab.repoPath) {
    return <GitDiffTabView key={activeTab.id} tab={activeTab} repoPath={activeTab.repoPath} />;
  }

  if (activeTab.kind === "diff") {
    const isAiEdit = !!activeTab.sourceTabId;
    const isAgentReview = activeTab.agentReviewId !== undefined && !activeTab.agentApplied;

    const handleAccept = (modified: string) => {
      if (activeTab.agentReviewId) {
        useAgentStore.getState().resolveEditReview(activeTab.agentReviewId, true);
        return;
      }
      if (activeTab.sourceTabId) {
        updateFileContent(activeTab.sourceTabId, modified);
      }
      closeTab(activeTab.id);
      useAIEditStore.getState().acceptEdit();
    };

    const handleReject = () => {
      if (activeTab.agentReviewId) {
        useAgentStore.getState().resolveEditReview(activeTab.agentReviewId, false);
        return;
      }
      closeTab(activeTab.id);
      useAIEditStore.getState().rejectEdit();
    };

    const showActions = isAiEdit || isAgentReview;

    return (
      <div className="flex h-full w-full flex-col">
        <div className="relative min-h-0 flex-1">
          <InlineDiff
            original={activeTab.original}
            modified={activeTab.modified}
            patchText={activeTab.patchText}
            filePath={activeTab.path}
            onAccept={showActions ? handleAccept : undefined}
            onReject={showActions ? handleReject : undefined}
          />
        </div>
      </div>
    );
  }

  if (activeTab.kind === "references") {
    return <ReferencesView tab={activeTab} />;
  }

  if (activeTab.kind === "history") {
    return <GitHistoryView />;
  }

  if (activeTab.kind === "database") {
    return (
      <Suspense fallback={null}>
        <DatabaseTabView key={activeTab.id} tab={activeTab} />
      </Suspense>
    );
  }

  if (activeTab.kind === "preview") {
    return <FilePreviewView key={activeTab.id} tab={activeTab} />;
  }

  return (
    <div className="flex h-full w-full flex-col">
      <DiskChangeNotice tabId={activeTab.id} path={activeTab.path} name={activeTab.name} />
      <div className="min-h-0 flex-1">
        <FileEditor
          content={activeTab.content}
          fileName={activeTab.name}
          filePath={activeTab.path}
          tabId={activeTab.id}
          isModified={activeTab.isModified}
          onChange={(value) => updateFileContent(activeTab.id, value)}
          vimEnabled={vimEnabled}
        />
      </div>
    </div>
  );
}
