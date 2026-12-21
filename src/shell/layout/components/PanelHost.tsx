import { Suspense, lazy } from "react";
import type { PanelKind } from "@/shared/layout/tree/types";

const EditorPanel = lazy(() => import("./panels/EditorPanel"));
const TerminalPanel = lazy(() => import("./panels/TerminalPanel"));
const RunOutputPanel = lazy(() => import("./panels/RunOutputPanel"));
const GitDiffPanel = lazy(() => import("./panels/GitDiffPanel"));
const GitHistoryPanel = lazy(() => import("./panels/GitHistoryPanel"));
const AIDiffPanel = lazy(() => import("./panels/AIDiffPanel"));
const MarkdownPanel = lazy(() => import("./panels/MarkdownPanel"));
const PreviewPanel = lazy(() => import("./panels/PreviewPanel"));
const ProblemsPanel = lazy(() => import("./panels/ProblemsPanel"));
const OutlinePanel = lazy(() => import("./panels/OutlinePanel"));
const SettingsPanel = lazy(() => import("./panels/SettingsPanel"));
const AIPanel = lazy(() => import("./panels/AIPanel"));
const WelcomePanel = lazy(() => import("./panels/WelcomePanel"));

interface PanelHostProps {
  panelId: string;
  kind: PanelKind;
}

export function PanelHost({ panelId, kind }: PanelHostProps) {
  return (
    <div className="group relative flex h-full w-full flex-col overflow-hidden bg-bg-root">
      <div className="min-h-0 flex-1">
        <Suspense fallback={<PanelSkeleton />}>
          <PanelContent kind={kind} panelId={panelId} />
        </Suspense>
      </div>
    </div>
  );
}

function PanelContent({ kind, panelId }: { kind: PanelKind; panelId: string }) {
  switch (kind) {
    case "editor":
      return <EditorPanel panelId={panelId} />;
    case "terminal":
      return <TerminalPanel panelId={panelId} />;
    case "run-output":
    case "output":
      return <RunOutputPanel />;
    case "git-diff":
      return <GitDiffPanel />;
    case "git-history":
      return <GitHistoryPanel />;
    case "ai-diff":
      return <AIDiffPanel />;
    case "markdown":
      return <MarkdownPanel />;
    case "preview":
      return <PreviewPanel />;
    case "problems":
      return <ProblemsPanel />;
    case "outline":
      return <OutlinePanel />;
    case "welcome":
      return <WelcomePanel />;
    case "settings":
      return <SettingsPanel />;
    case "ai":
      return <AIPanel />;
    default:
      return null;
  }
}

function PanelSkeleton() {
  return (
    <div className="flex h-full w-full items-center justify-center text-ui-sm text-fg-muted">
      Loading panel…
    </div>
  );
}
