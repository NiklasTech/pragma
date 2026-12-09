import type { Icon } from "@phosphor-icons/react";
import {
  ArrowClockwise,
  CaretRight,
  Circle,
  Info,
  Play,
  Spinner,
  Stop,
  Terminal,
  TextAlignLeft,
  Trash,
} from "@phosphor-icons/react";

import { Button } from "@/shared/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/shared/components/ui/collapsible";
import { dockerSize } from "@/shared/lib/dockerFormat";
import { cn } from "@/shared/lib/utils";
import type { DockerContainer } from "@/shared/stores/docker";
import type { ContainerStats } from "@/shared/stores/dockerDetails";
import { ServerUrlLink } from "../ServerUrlLink";

/** What a container row can do; the panel decides how. */
export interface ContainerActions {
  busy: string | null;
  start: (id: string) => void;
  stop: (id: string) => void;
  restart: (id: string) => void;
  logs: (container: DockerContainer) => void;
  shell: (container: DockerContainer) => void;
  details: (container: DockerContainer) => void;
  remove: (container: DockerContainer) => void;
}

export function isRunning(container: DockerContainer): boolean {
  return container.state.toLowerCase() === "running";
}

export function StatusDot({ state }: { state: string }) {
  const normalized = state.toLowerCase();
  const color =
    normalized === "running"
      ? "text-status-success"
      : normalized === "exited" || normalized === "dead"
        ? "text-status-error"
        : "text-status-warning";
  return <Circle size={7} weight="fill" className={cn("shrink-0", color)} />;
}

export function HealthLabel({ health }: { health: string | null }) {
  if (!health) return null;
  const color =
    health === "healthy"
      ? "text-status-success"
      : health === "unhealthy"
        ? "text-status-error"
        : "text-status-warning";
  return <span className={cn("shrink-0 text-ui-xs", color)}>{health}</span>;
}

export function DockerActionButton({
  icon: Icon,
  title,
  busy,
  onClick,
}: {
  icon: Icon;
  title: string;
  busy: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      disabled={busy}
      onClick={onClick}
      title={title}
      aria-label={title}
      className="text-fg-muted"
    >
      {busy ? <Spinner size={12} className="animate-spin" /> : <Icon size={12} />}
    </Button>
  );
}

/** Published ports, CPU and memory of a container. */
export function ContainerFacts({
  container,
  stats,
  rootPath,
}: {
  container: DockerContainer;
  stats: ContainerStats | undefined;
  rootPath: string;
}) {
  const ports = container.ports;
  if (ports.length === 0 && !stats) return null;
  return (
    <div className="flex flex-col gap-0.5">
      {ports.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-1.5">
          {ports.map((port) =>
            port.protocol === "tcp" ? (
              <ServerUrlLink
                key={`${port.host_port}-${port.protocol}`}
                url={`http://localhost:${port.host_port}`}
                rootPath={rootPath}
              />
            ) : (
              <span
                key={`${port.host_port}-${port.protocol}`}
                className="font-mono text-ui-xs text-fg-muted"
              >
                {port.host_port}/{port.protocol}
              </span>
            ),
          )}
        </div>
      )}
      {stats && (
        <span className="font-mono text-ui-xs text-fg-muted tabular-nums">
          CPU {stats.cpu_percent.toFixed(1)}% · {dockerSize(stats.memory_used)}
          {stats.memory_limit > 0 ? ` / ${dockerSize(stats.memory_limit)}` : ""}
        </span>
      )}
    </div>
  );
}

export function ContainerRow({
  container,
  actions,
  stats,
  rootPath,
}: {
  container: DockerContainer;
  actions: ContainerActions;
  stats: ContainerStats | undefined;
  rootPath: string;
}) {
  const running = isRunning(container);
  const name = container.names[0] ?? container.id.slice(0, 12);
  const busy = actions.busy?.endsWith(`-${container.id}`) ?? false;

  return (
    <div className="group flex flex-col gap-1 rounded-md px-2 py-1.5 hover:bg-bg-hover">
      <div className="flex min-w-0 items-center gap-2">
        <StatusDot state={container.state} />
        <span className="truncate text-ui-sm font-medium text-fg-default" title={name}>
          {name}
        </span>
        <HealthLabel health={container.health} />
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-ui-xs text-fg-muted" title={container.image}>
          {container.image}
        </span>
        <span className="shrink-0 text-ui-xs text-fg-muted capitalize">{container.status}</span>
      </div>
      <ContainerFacts container={container} stats={stats} rootPath={rootPath} />
      <div className="flex items-center gap-1">
        {running ? (
          <>
            <DockerActionButton
              icon={Stop}
              title="Stop"
              busy={busy}
              onClick={() => actions.stop(container.id)}
            />
            <DockerActionButton
              icon={ArrowClockwise}
              title="Restart"
              busy={busy}
              onClick={() => actions.restart(container.id)}
            />
          </>
        ) : (
          <DockerActionButton
            icon={Play}
            title="Start"
            busy={busy}
            onClick={() => actions.start(container.id)}
          />
        )}
        <DockerActionButton
          icon={TextAlignLeft}
          title="Logs"
          busy={busy}
          onClick={() => actions.logs(container)}
        />
        {running && (
          <DockerActionButton
            icon={Terminal}
            title="Shell"
            busy={busy}
            onClick={() => actions.shell(container)}
          />
        )}
        <DockerActionButton
          icon={Info}
          title="Details"
          busy={busy}
          onClick={() => actions.details(container)}
        />
        <DockerActionButton
          icon={Trash}
          title="Remove"
          busy={busy}
          onClick={() => actions.remove(container)}
        />
      </div>
    </div>
  );
}

export function ContainerGroup({
  title,
  containers,
  defaultOpen,
  actions,
  stats,
  rootPath,
}: {
  title: string;
  containers: DockerContainer[];
  defaultOpen: boolean;
  actions: ContainerActions;
  stats: Record<string, ContainerStats>;
  rootPath: string;
}) {
  if (containers.length === 0) {
    return null;
  }

  return (
    <Collapsible defaultOpen={defaultOpen}>
      <CollapsibleTrigger className="group flex w-full items-center justify-between rounded-md px-1 py-1 text-ui-xs font-semibold uppercase tracking-wider text-fg-muted transition-colors hover:bg-bg-hover hover:text-fg-default">
        <span className="flex items-center gap-1.5">
          {title}
          <span className="rounded-full bg-bg-active px-1.5 py-0 text-ui-xs text-fg-default">
            {containers.length}
          </span>
        </span>
        <CaretRight size={11} className="transition-transform group-data-[panel-open]:rotate-90" />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="mt-0.5 space-y-0.5">
          {containers.map((container) => (
            <ContainerRow
              key={container.id}
              container={container}
              actions={actions}
              stats={stats[container.id]}
              rootPath={rootPath}
            />
          ))}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
