import { EyeSlash, Play, Plus, Stop } from "@phosphor-icons/react";
import { SectionLabel } from "@/shared/components/SectionLabel";
import { IconButton } from "@/shared/components/ui/icon-button";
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
    <div className="group flex items-center gap-2 rounded-md px-1 py-1 hover:bg-bg-hover">
      <div className="flex min-w-0 flex-1 flex-col">
        <span
          className="truncate text-ui-sm text-fg-default"
          title={config.detect ? `Found in ${config.detect}` : undefined}
        >
          {config.name}
        </span>
        <span className="truncate font-mono text-ui-xs text-fg-subtle" title={config.command}>
          {config.command}
        </span>
        {runningProcessId && usage && (
          <span className="text-ui-xs tabular-nums text-fg-muted">{formatUsage(usage)}</span>
        )}
        {runningProcessId && url && <ServerUrlLink url={url} rootPath={rootPath} />}
        {result && <TaskResultLabel result={result} />}
      </div>
      <div className="flex shrink-0 items-center gap-0.5 text-fg-muted">
        <div className="flex items-center gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
          <IconButton icon={Plus} size="sm" label="Add to processes" onClick={onAccept} />
          <IconButton icon={EyeSlash} size="sm" label="Ignore suggestion" onClick={onReject} />
        </div>
        {runningProcessId ? (
          <IconButton icon={Stop} size="sm" label="Stop" onClick={onStop} />
        ) : (
          <IconButton icon={Play} size="sm" label="Run" onClick={onRun} />
        )}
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
          <SectionLabel title={group.label} count={group.items.length} />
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
