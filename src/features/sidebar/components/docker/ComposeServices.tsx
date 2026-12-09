import { ArrowClockwise, Info, Play, Stop, TextAlignLeft } from "@phosphor-icons/react";

import type { DockerContainer } from "@/shared/stores/docker";
import type { ComposeServiceAction, ContainerStats } from "@/shared/stores/dockerDetails";
import {
  ContainerFacts,
  DockerActionButton,
  HealthLabel,
  isRunning,
  StatusDot,
  type ContainerActions,
} from "./ContainerRow";

export const COMPOSE_SERVICE = "com.docker.compose.service";

/** One compose service of the project, with the container compose made for it. */
function ServiceRow({
  service,
  container,
  busy,
  stats,
  rootPath,
  actions,
  onRun,
}: {
  service: string;
  container: DockerContainer | undefined;
  busy: boolean;
  stats: ContainerStats | undefined;
  rootPath: string;
  actions: ContainerActions;
  onRun: (service: string, action: ComposeServiceAction) => void;
}) {
  const running = container ? isRunning(container) : false;
  return (
    <div className="flex flex-col gap-1 rounded-md px-2 py-1.5 hover:bg-bg-hover">
      <div className="flex min-w-0 items-center gap-2">
        <StatusDot state={container?.state ?? "exited"} />
        <span className="truncate text-ui-sm font-medium text-fg-default" title={service}>
          {service}
        </span>
        {container && <HealthLabel health={container.health} />}
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-ui-xs text-fg-muted" title={container?.image}>
          {container?.image ?? ""}
        </span>
        <span className="shrink-0 text-ui-xs text-fg-muted capitalize">
          {container?.status ?? "not created"}
        </span>
      </div>
      {container && <ContainerFacts container={container} stats={stats} rootPath={rootPath} />}
      <div className="flex items-center gap-1">
        {running ? (
          <DockerActionButton
            icon={ArrowClockwise}
            title={`Restart ${service}`}
            busy={busy}
            onClick={() => onRun(service, "restart")}
          />
        ) : (
          <DockerActionButton
            icon={Play}
            title={`Up ${service}`}
            busy={busy}
            onClick={() => onRun(service, "up")}
          />
        )}
        {container && (
          <>
            <DockerActionButton
              icon={Stop}
              title={`Down ${service}`}
              busy={busy}
              onClick={() => onRun(service, "down")}
            />
            <DockerActionButton
              icon={TextAlignLeft}
              title={`Logs of ${service}`}
              busy={busy}
              onClick={() => actions.logs(container)}
            />
            <DockerActionButton
              icon={Info}
              title={`Details of ${service}`}
              busy={busy}
              onClick={() => actions.details(container)}
            />
          </>
        )}
      </div>
    </div>
  );
}

/** The services of the project's compose file, each with up, restart, down and logs. */
export function ComposeServices({
  services,
  containers,
  busy,
  stats,
  rootPath,
  actions,
  onRun,
}: {
  services: string[];
  containers: DockerContainer[];
  busy: Record<string, ComposeServiceAction>;
  stats: Record<string, ContainerStats>;
  rootPath: string;
  actions: ContainerActions;
  onRun: (service: string, action: ComposeServiceAction) => void;
}) {
  if (services.length === 0) return null;
  return (
    <div className="space-y-0.5">
      {services.map((service) => {
        const container = containers.find((c) => c.labels[COMPOSE_SERVICE] === service);
        return (
          <ServiceRow
            key={service}
            service={service}
            container={container}
            busy={service in busy}
            stats={container ? stats[container.id] : undefined}
            rootPath={rootPath}
            actions={actions}
            onRun={onRun}
          />
        );
      })}
    </div>
  );
}
