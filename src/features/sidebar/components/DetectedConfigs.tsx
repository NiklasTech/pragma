import { Play, Plus, Stop, Trash } from "@phosphor-icons/react";
import { Button } from "@/shared/components/ui/button";
import type { RunConfig, RunProcess } from "@/shared/stores/runConfig";
import { findConfigStatus, groupDetected, taskResult } from "./processConfigs";
import { ServerUrlLink } from "./ServerUrlLink";
import { TaskResultLabel } from "./TaskResultLabel";
import { formatUsage, type RunUsage } from "./runUsage";

function DetectedConfigRow({
  config,
  runningProcessId,
  url,
  rootPath,
  last,
  usage,
  onRun,
  onStop,
  onAccept,
  onReject,
}: {
  config: RunConfig;
  runningProcessId: string | undefined;
  url: string | undefined;
  rootPath: string;
  last: RunProcess | undefined;
  usage: RunUsage | undefined;
  onRun: () => void;
  onStop: () => void;
  onAccept: () => void;
  onReject: () => void;
}) {
  const result = config.kind === "task" ? taskResult(last) : null;
  return (
    <div className="group flex items-center justify-between gap-2 rounded-md px-2 py-1.5 hover:bg-bg-hover">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate text-ui-sm font-medium text-fg-default">{config.name}</span>
        <span className="truncate text-ui-xs text-fg-muted" title={config.command}>
          {config.command}
        </span>
        {config.detect && (
          <span className="text-ui-xs text-fg-subtle">Detected: {config.detect}</span>
        )}
        {runningProcessId && usage && (
          <span className="text-ui-xs tabular-nums text-fg-muted">{formatUsage(usage)}</span>
        )}
        {runningProcessId && url && <ServerUrlLink url={url} rootPath={rootPath} />}
        {result && <TaskResultLabel result={result} />}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {runningProcessId ? (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Stop"
            onClick={onStop}
            title="Stop"
            className="text-fg-muted"
          >
            <Stop size={12} />
          </Button>
        ) : (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Run"
            onClick={onRun}
            title="Run"
            className="text-fg-muted"
          >
            <Play size={12} />
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Add process"
          onClick={onAccept}
          title="Add process"
          className="text-fg-muted hover:text-status-success"
        >
          <Plus size={12} weight="bold" />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Ignore suggestion"
          onClick={onReject}
          title="Ignore suggestion"
          className="text-fg-muted hover:text-status-error"
        >
          <Trash size={12} />
        </Button>
      </div>
    </div>
  );
}

/** The project's detected servers and tasks: run one right away, or add it to the processes. */
export function DetectedConfigs({
  configs,
  processes,
  usage,
  rootPath,
  onRun,
  onStop,
  onAccept,
  onReject,
}: {
  configs: RunConfig[];
  processes: RunProcess[];
  usage: Record<string, RunUsage>;
  rootPath: string;
  onRun: (config: RunConfig) => void;
  onStop: (processId: string) => void;
  onAccept: (index: number) => void;
  onReject: (index: number) => void;
}) {
  return (
    <>
      {groupDetected(configs).map((group) => (
        <div key={group.label} className="space-y-1.5">
          <div className="flex items-center justify-between px-1">
            <span className="text-ui-xs font-semibold uppercase tracking-wider text-fg-muted">
              {group.label}
            </span>
            <span className="text-ui-xs text-fg-muted">{group.items.length}</span>
          </div>
          <div className="space-y-0.5">
            {group.items.map(({ config, index }) => {
              const { status, processId, url, last } = findConfigStatus(config, processes);
              return (
                <DetectedConfigRow
                  key={`${config.detect ?? ""}:${config.cwd ?? ""}:${config.name}`}
                  config={config}
                  runningProcessId={status === "running" ? processId : undefined}
                  url={url}
                  rootPath={rootPath}
                  last={last}
                  usage={status === "running" && processId ? usage[processId] : undefined}
                  onRun={() => onRun(config)}
                  onStop={() => processId && onStop(processId)}
                  onAccept={() => onAccept(index)}
                  onReject={() => onReject(index)}
                />
              );
            })}
          </div>
        </div>
      ))}
    </>
  );
}
