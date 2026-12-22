import { useMemo, useState } from "react";
import {
  CaretDown,
  CaretRight,
  CheckCircle,
  FileText,
  Info,
  Warning,
  WarningCircle,
} from "@phosphor-icons/react";
import { openWorkspaceFile } from "@/features/ai/components/openWorkspaceFile";
import { PanelEmptyState } from "@/shared/components/PanelEmptyState";
import { Button } from "@/shared/components/ui/button";
import { SegmentedControl } from "@/shared/components/ui/segmented-control";
import { cn } from "@/shared/lib/utils";
import { useProblemsStore, type ProblemSeverity } from "@/shared/stores/problems";
import { useEditorStore } from "@/shared/stores/editor";
import { useEditorPanelId } from "@/shared/hooks/useEditorPanelId";
import { countBySeverity, groupProblemsByFile } from "./problemGroups";

const severityConfig: Record<
  ProblemSeverity,
  { icon: typeof Warning; label: string; color: string }
> = {
  error: { icon: WarningCircle, label: "Error", color: "text-status-error" },
  warning: { icon: Warning, label: "Warning", color: "text-status-warning" },
  info: { icon: Info, label: "Info", color: "text-status-info" },
};

type SeverityFilter = "all" | ProblemSeverity;

const severityFilters: { id: SeverityFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "error", label: "Errors" },
  { id: "warning", label: "Warnings" },
  { id: "info", label: "Info" },
];

export default function ProblemsPanel() {
  const problems = useProblemsStore((s) => s.problems);
  const editorPanelId = useEditorPanelId();
  const [filter, setFilter] = useState<SeverityFilter>("all");
  const [collapsedFiles, setCollapsedFiles] = useState<string[]>([]);

  const counts = useMemo(() => countBySeverity(problems), [problems]);
  const filterCounts: Record<SeverityFilter, number> = {
    all: problems.length,
    error: counts.error,
    warning: counts.warning,
    info: counts.info,
  };
  const visibleProblems = useMemo(
    () => (filter === "all" ? problems : problems.filter((p) => p.severity === filter)),
    [problems, filter],
  );
  const groups = useMemo(() => groupProblemsByFile(visibleProblems), [visibleProblems]);

  const toggleFile = (filePath: string) => {
    setCollapsedFiles((current) =>
      current.includes(filePath)
        ? current.filter((entry) => entry !== filePath)
        : [...current, filePath],
    );
  };

  const openProblem = async (filePath: string, line: number, column: number) => {
    if (!(await openWorkspaceFile(filePath, editorPanelId))) return;
    const { activeTabId, goToPosition } = useEditorStore.getState();
    if (activeTabId) goToPosition(activeTabId, { line, column });
  };

  return (
    <div className="flex h-full w-full flex-col">
      <div className="flex shrink-0 items-center border-b border-border-subtle px-3 py-2">
        <SegmentedControl<SeverityFilter>
          label="Severity"
          value={filter}
          onValueChange={setFilter}
          options={severityFilters.map(({ id, label }) => ({
            value: id,
            label,
            count: filterCounts[id],
          }))}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {visibleProblems.length === 0 ? (
          <div className="flex h-full flex-col">
            <PanelEmptyState
              icon={CheckCircle}
              title={problems.length === 0 ? "No problems" : "No problems of this kind"}
              description="Errors and warnings from language servers and extensions show up here."
            />
          </div>
        ) : (
          <ul>
            {groups.map((group) => {
              const isCollapsed = collapsedFiles.includes(group.filePath);
              return (
                <li key={group.filePath} className="border-b border-border-subtle last:border-b-0">
                  <Button
                    variant="ghost"
                    onClick={() => toggleFile(group.filePath)}
                    aria-expanded={!isCollapsed}
                    className="w-full justify-start gap-2 rounded-none px-3 py-1.5 text-left text-fg-default h-auto whitespace-normal font-normal"
                  >
                    {isCollapsed ? (
                      <CaretRight size={12} className="shrink-0 text-fg-subtle" />
                    ) : (
                      <CaretDown size={12} className="shrink-0 text-fg-subtle" />
                    )}
                    <FileText size={14} className="shrink-0 text-fg-subtle" />
                    <span className="min-w-0 flex-1 truncate text-ui-xs text-fg-default">
                      {group.filePath}
                    </span>
                    <span className="shrink-0 text-ui-2xs text-fg-subtle">
                      {group.problems.length}
                    </span>
                  </Button>
                  {!isCollapsed && (
                    <ul className="divide-y divide-border-subtle">
                      {group.problems.map((problem) => {
                        const config = severityConfig[problem.severity];
                        const Icon = config.icon;
                        return (
                          <li key={problem.id}>
                            <Button
                              variant="ghost"
                              onClick={() =>
                                void openProblem(problem.filePath, problem.line, problem.column)
                              }
                              className="w-full items-start justify-start gap-3 rounded-none py-2 pr-3 pl-8 text-left text-fg-default h-auto whitespace-normal font-normal"
                            >
                              <Icon size={16} className={cn("mt-0.5 shrink-0", config.color)} />
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-ui-sm text-fg-default select-text">
                                  {problem.message}
                                </p>
                                <p className="mt-0.5 flex items-center gap-1 text-ui-xs text-fg-muted">
                                  <span className="truncate">
                                    {problem.line}:{problem.column}
                                  </span>
                                  <span className="rounded bg-bg-hover px-1 text-ui-2xs text-fg-subtle">
                                    {problem.source}
                                  </span>
                                </p>
                              </div>
                            </Button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
