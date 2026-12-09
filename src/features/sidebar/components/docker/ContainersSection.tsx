import { useEffect, useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { Cube, Plus, Spinner } from "@phosphor-icons/react";

import { Button } from "@/shared/components/ui/button";
import { PanelEmptyState } from "@/shared/components/PanelEmptyState";
import { cn } from "@/shared/lib/utils";
import { useDockerStore, type DockerContainer, type RuntimeInfo } from "@/shared/stores/docker";
import {
  containerRef,
  useDockerDetails,
  type ComposeServiceAction,
} from "@/shared/stores/dockerDetails";
import { COMPOSE_SERVICE, ComposeServices } from "./ComposeServices";
import { ContainerGroup, type ContainerActions } from "./ContainerRow";
import type { DockerConfirmRequest } from "./ConfirmDockerAction";
import { useContainerStats } from "./useContainerStats";

const COMPOSE_PROJECT = "com.docker.compose.project";

function ComposeButton({
  label,
  busy,
  onClick,
}: {
  label: string;
  busy: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={busy}
      onClick={onClick}
      className="h-6 text-ui-xs px-2 py-0"
    >
      {busy ? (
        <Spinner size={11} className="animate-spin mr-1" />
      ) : (
        <Plus size={11} className="mr-1" />
      )}
      {label}
    </Button>
  );
}

/** The containers tab: compose controls, the project's services and every other container. */
export function ContainersSection({
  runtime,
  onConfirm,
  onRemove,
}: {
  runtime: RuntimeInfo;
  onConfirm: (request: DockerConfirmRequest) => void;
  onRemove: (container: DockerContainer) => void;
}) {
  const docker = useDockerStore(
    useShallow((s) => ({
      containers: s.containers,
      actionBusy: s.actionBusy,
      workspaceRoot: s.workspaceRoot,
      startContainer: s.startContainer,
      stopContainer: s.stopContainer,
      restartContainer: s.restartContainer,
      composeUp: s.composeUp,
      composeDown: s.composeDown,
      composeBuild: s.composeBuild,
      composeRestart: s.composeRestart,
      openExecTab: s.openExecTab,
    })),
  );
  const details = useDockerDetails(
    useShallow((s) => ({
      stats: s.stats,
      services: s.services,
      serviceBusy: s.serviceBusy,
      loadServices: s.loadServices,
      runService: s.runService,
      showLogs: s.showLogs,
      showDetails: s.showDetails,
    })),
  );
  const [statsEnabled, setStatsEnabled] = useState(false);
  const { containers, workspaceRoot } = docker;
  const { loadServices } = details;
  useContainerStats(statsEnabled, containers);

  useEffect(() => {
    if (runtime.compose_file) void loadServices();
  }, [runtime.compose_file, workspaceRoot, loadServices]);

  const projectName = runtime.compose_project_name;
  const { serviceContainers, projectContainers, otherContainers } = useMemo(() => {
    const services = new Set(details.services);
    const service: DockerContainer[] = [];
    const project: DockerContainer[] = [];
    const other: DockerContainer[] = [];
    for (const container of containers) {
      const inProject = projectName !== null && container.labels[COMPOSE_PROJECT] === projectName;
      if (inProject && services.has(container.labels[COMPOSE_SERVICE] ?? "")) {
        service.push(container);
      } else if (inProject) {
        project.push(container);
      } else {
        other.push(container);
      }
    }
    return { serviceContainers: service, projectContainers: project, otherContainers: other };
  }, [containers, projectName, details.services]);

  const actions: ContainerActions = {
    busy: docker.actionBusy,
    start: (id) => void docker.startContainer(id),
    stop: (id) => void docker.stopContainer(id),
    restart: (id) => void docker.restartContainer(id),
    logs: (container) => details.showLogs(containerRef(container)),
    shell: (container) => docker.openExecTab(container),
    details: (container) => details.showDetails(containerRef(container)),
    remove: onRemove,
  };

  const runService = (service: string, action: ComposeServiceAction) => {
    if (action !== "down") {
      void details.runService(service, action);
      return;
    }
    onConfirm({
      title: `Take down ${service}?`,
      description: `The containers of ${service} are stopped and removed. Its volumes stay.`,
      action: "Take down",
      run: () => void details.runService(service, "down"),
    });
  };

  const composeBusy = docker.actionBusy?.startsWith("compose-") ?? false;

  return (
    <>
      {runtime.compose_file && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between px-1">
            <span className="text-ui-xs font-semibold uppercase tracking-wider text-fg-muted">
              Compose
            </span>
            <span className="text-ui-xs text-fg-muted">{runtime.compose_file}</span>
          </div>
          <div className="flex flex-wrap gap-1">
            <ComposeButton label="Up" busy={composeBusy} onClick={() => void docker.composeUp()} />
            <ComposeButton
              label="Down"
              busy={composeBusy}
              onClick={() => void docker.composeDown()}
            />
            <ComposeButton
              label="Build"
              busy={composeBusy}
              onClick={() => void docker.composeBuild()}
            />
            <ComposeButton
              label="Restart"
              busy={composeBusy}
              onClick={() => void docker.composeRestart()}
            />
          </div>
          <ComposeServices
            services={details.services}
            containers={serviceContainers}
            busy={details.serviceBusy}
            stats={details.stats}
            rootPath={workspaceRoot}
            actions={actions}
            onRun={runService}
          />
        </div>
      )}

      <div className="space-y-2">
        <div className="flex items-center justify-between px-1">
          <span className="text-ui-xs font-semibold uppercase tracking-wider text-fg-muted">
            Containers
          </span>
          <Button
            variant="ghost"
            size="xs"
            aria-pressed={statsEnabled}
            onClick={() => setStatsEnabled((v) => !v)}
            title="Show CPU and memory of running containers"
            className={cn("px-1.5 font-normal", statsEnabled && "bg-bg-active text-fg-default")}
          >
            Stats
          </Button>
        </div>
        {containers.length === 0 ? (
          <PanelEmptyState
            icon={Cube}
            title="No containers found"
            description="Start a container or check your Docker connection."
            className="py-4"
          />
        ) : (
          <>
            <ContainerGroup
              title="Project"
              defaultOpen
              containers={projectContainers}
              actions={actions}
              stats={details.stats}
              rootPath={workspaceRoot}
            />
            <ContainerGroup
              title="Other"
              defaultOpen={serviceContainers.length + projectContainers.length === 0}
              containers={otherContainers}
              actions={actions}
              stats={details.stats}
              rootPath={workspaceRoot}
            />
          </>
        )}
      </div>
    </>
  );
}
