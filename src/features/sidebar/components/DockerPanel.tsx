import { useShallow } from "zustand/react/shallow";
import { useEffect, useMemo, useState } from "react";
import type { Icon } from "@phosphor-icons/react";
import {
  ArrowClockwise,
  CaretDown,
  CaretRight,
  Circle,
  Cube,
  Play,
  Plus,
  Spinner,
  Stop,
  Terminal,
  TextAlignLeft,
  Trash,
  Warning,
} from "@phosphor-icons/react";
import { Button } from "@/shared/components/ui/button";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/shared/components/ui/collapsible";
import { ScrollArea } from "@/shared/components/ui/scroll-area";
import { Tabs, TabsList, TabsTrigger } from "@/shared/components/ui/tabs";
import { PanelHeader } from "@/shared/components/PanelHeader";
import { PanelEmptyState } from "@/shared/components/PanelEmptyState";
import { cn } from "@/shared/lib/utils";
import { useDockerStore, type DockerContainer } from "@/shared/stores/docker";
import { useDockerResources, type DockerListKind } from "@/shared/stores/dockerResources";
import { ConfirmDockerAction, type DockerConfirmRequest } from "./docker/ConfirmDockerAction";
import { DockerResourceView } from "./docker/DockerResourceView";
import { DockerUnavailable } from "./docker/DockerUnavailable";

type DockerSection = "containers" | DockerListKind;

const SECTIONS: { value: DockerSection; label: string }[] = [
  { value: "containers", label: "Containers" },
  { value: "image", label: "Images" },
  { value: "volume", label: "Volumes" },
  { value: "network", label: "Networks" },
];

function isProjectContainer(container: DockerContainer, projectName: string | null): boolean {
  if (!projectName) return false;
  const composeProject = container.labels["com.docker.compose.project"];
  return composeProject === projectName;
}

function StatusDot({ state }: { state: string }) {
  const normalized = state.toLowerCase();
  const color =
    normalized === "running"
      ? "text-status-success"
      : normalized === "exited" || normalized === "dead"
        ? "text-status-error"
        : "text-status-warning";
  return <Circle size={7} weight="fill" className={cn("shrink-0", color)} />;
}

function ContainerRow({
  container,
  actionBusy,
  onStart,
  onStop,
  onRestart,
  onLogs,
  onExec,
  onRemove,
}: {
  container: DockerContainer;
  actionBusy: string | null;
  onStart: (id: string) => void;
  onStop: (id: string) => void;
  onRestart: (id: string) => void;
  onLogs: (c: DockerContainer) => void;
  onExec: (c: DockerContainer) => void;
  onRemove: (c: DockerContainer) => void;
}) {
  const isRunning = container.state.toLowerCase() === "running";
  const name = container.names[0] ?? container.id.slice(0, 12);
  const busy =
    actionBusy === `start-${container.id}` ||
    actionBusy === `stop-${container.id}` ||
    actionBusy === `restart-${container.id}`;

  return (
    <div className="group flex flex-col gap-1 rounded-md px-2 py-1.5 hover:bg-bg-hover">
      <div className="flex items-center gap-2 min-w-0">
        <StatusDot state={container.state} />
        <span className="truncate text-ui-sm font-medium text-fg-default" title={name}>
          {name}
        </span>
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-ui-xs text-fg-muted" title={container.image}>
          {container.image}
        </span>
        <span className="shrink-0 text-ui-xs text-fg-muted capitalize">{container.status}</span>
      </div>
      <div className="flex items-center gap-1">
        {isRunning ? (
          <>
            <DockerActionButton
              icon={Stop}
              title="Stop"
              busy={busy}
              onClick={() => onStop(container.id)}
            />
            <DockerActionButton
              icon={ArrowClockwise}
              title="Restart"
              busy={busy}
              onClick={() => onRestart(container.id)}
            />
            <DockerActionButton
              icon={TextAlignLeft}
              title="Logs"
              busy={busy}
              onClick={() => onLogs(container)}
            />
            <DockerActionButton
              icon={Terminal}
              title="Shell"
              busy={busy}
              onClick={() => onExec(container)}
            />
          </>
        ) : (
          <>
            <DockerActionButton
              icon={Play}
              title="Start"
              busy={busy}
              onClick={() => onStart(container.id)}
            />
            <DockerActionButton
              icon={TextAlignLeft}
              title="Logs"
              busy={busy}
              onClick={() => onLogs(container)}
            />
          </>
        )}
        <DockerActionButton
          icon={Trash}
          title="Remove"
          busy={busy}
          onClick={() => onRemove(container)}
        />
      </div>
    </div>
  );
}

function DockerActionButton({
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
      className="text-fg-muted"
    >
      {busy ? <Spinner size={12} className="animate-spin" /> : <Icon size={12} />}
    </Button>
  );
}

export function ContainerGroup({
  title,
  containers,
  defaultOpen,
  actionBusy,
  onStart,
  onStop,
  onRestart,
  onLogs,
  onExec,
  onRemove,
}: {
  title: string;
  containers: DockerContainer[];
  defaultOpen: boolean;
  actionBusy: string | null;
  onStart: (id: string) => void;
  onStop: (id: string) => void;
  onRestart: (id: string) => void;
  onLogs: (c: DockerContainer) => void;
  onExec: (c: DockerContainer) => void;
  onRemove: (c: DockerContainer) => void;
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
        <CaretDown size={11} className="transition-transform group-data-[state=closed]:hidden" />
        <CaretRight size={11} className="transition-transform group-data-[state=open]:hidden" />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="mt-0.5 space-y-0.5">
          {containers.map((container) => (
            <ContainerRow
              key={container.id}
              container={container}
              actionBusy={actionBusy}
              onStart={onStart}
              onStop={onStop}
              onRestart={onRestart}
              onLogs={onLogs}
              onExec={onExec}
              onRemove={onRemove}
            />
          ))}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

export function DockerPanel() {
  const {
    containers,
    runtime,
    isLoading,
    runtimeLoading,
    actionBusy,
    error,
    workspaceRoot,
    loadContainers,
    loadRuntimeInfo,
    startContainer,
    stopContainer,
    restartContainer,
    composeUp,
    composeDown,
    composeBuild,
    composeRestart,
    openLogsTab,
    openExecTab,
  } = useDockerStore(
    useShallow((s) => ({
      containers: s.containers,
      runtime: s.runtime,
      isLoading: s.isLoading,
      runtimeLoading: s.runtimeLoading,
      actionBusy: s.actionBusy,
      error: s.error,
      workspaceRoot: s.workspaceRoot,
      loadContainers: s.loadContainers,
      loadRuntimeInfo: s.loadRuntimeInfo,
      startContainer: s.startContainer,
      stopContainer: s.stopContainer,
      restartContainer: s.restartContainer,
      composeUp: s.composeUp,
      composeDown: s.composeDown,
      composeBuild: s.composeBuild,
      composeRestart: s.composeRestart,
      openLogsTab: s.openLogsTab,
      openExecTab: s.openExecTab,
    })),
  );

  const [statsEnabled, setStatsEnabled] = useState(false);
  const [section, setSection] = useState<DockerSection>("containers");
  const [confirm, setConfirm] = useState<DockerConfirmRequest | null>(null);
  const { resourceError, loadResources, removeResource } = useDockerResources(
    useShallow((s) => ({
      resourceError: s.error,
      loadResources: s.load,
      removeResource: s.remove,
    })),
  );

  const askRemoveContainer = (container: DockerContainer) => {
    const name = container.names[0] ?? container.id.slice(0, 12);
    setConfirm({
      title: `Remove ${name}?`,
      description:
        container.state.toLowerCase() === "running"
          ? `${name} is stopped and removed. Its volumes stay.`
          : `${name} is removed. Its volumes stay.`,
      action: "Remove",
      run: () => void removeResource("container", container.id),
    });
  };

  const refresh = () => {
    if (!runtime?.available) void loadRuntimeInfo();
    else if (section === "containers") void loadContainers();
    else void loadResources(section);
  };

  useEffect(() => {
    void loadRuntimeInfo();
  }, [workspaceRoot, loadRuntimeInfo]);

  useEffect(() => {
    if (!runtime?.available) return;
    void loadContainers();
    const interval = window.setInterval(() => {
      void loadContainers();
    }, 3000);
    return () => window.clearInterval(interval);
  }, [runtime?.available, loadContainers]);

  const composeBusy =
    actionBusy === "compose-up" ||
    actionBusy === "compose-down" ||
    actionBusy === "compose-build" ||
    actionBusy === "compose-restart";

  const projectName = runtime?.compose_project_name ?? null;
  const { projectContainers, otherContainers } = useMemo(() => {
    const project: DockerContainer[] = [];
    const other: DockerContainer[] = [];
    for (const container of containers) {
      if (isProjectContainer(container, projectName)) {
        project.push(container);
      } else {
        other.push(container);
      }
    }
    return { projectContainers: project, otherContainers: other };
  }, [containers, projectName]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader
        title={
          containers.length > 0
            ? `${containers.length} container${containers.length === 1 ? "" : "s"}`
            : undefined
        }
        actions={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Refresh"
            onClick={refresh}
            disabled={isLoading}
            title="Refresh"
            className="text-fg-muted sm:size-7"
          >
            {isLoading ? (
              <Spinner size={12} className="animate-spin" />
            ) : (
              <ArrowClockwise size={12} />
            )}
          </Button>
        }
      />

      <ScrollArea className="flex-1 min-h-0">
        <div className="space-y-3 p-2">
          {runtimeLoading ? (
            <div className="flex items-center justify-center py-6">
              <Spinner size={18} className="animate-spin text-fg-muted" />
            </div>
          ) : runtime === null ? (
            <PanelEmptyState
              icon={Warning}
              title="Docker detection failed"
              description="Failed to detect Docker or Podman runtime. Make sure it is installed and running."
            >
              {error && (
                <Alert variant="destructive" className="w-full text-left">
                  <Warning size={16} />
                  <AlertDescription className="text-ui-base">{error}</AlertDescription>
                </Alert>
              )}
            </PanelEmptyState>
          ) : !runtime.available ? (
            <DockerUnavailable runtime={runtime} />
          ) : (
            <>
              <div className="flex items-center justify-between rounded-md bg-bg-hover px-2 py-1.5">
                <span className="min-w-0 truncate text-ui-xs text-fg-muted">
                  {runtime.endpoint ?? runtime.runtime} · {runtime.version || runtime.runtime}
                </span>
                <span className="text-ui-xs text-status-success">connected</span>
              </div>

              {error && (
                <Alert variant="destructive">
                  <Warning size={16} />
                  <AlertDescription className="text-ui-base">{error}</AlertDescription>
                </Alert>
              )}

              {resourceError && (
                <Alert variant="destructive">
                  <Warning size={16} />
                  <AlertDescription className="text-ui-base">{resourceError}</AlertDescription>
                </Alert>
              )}

              <Tabs value={section} onValueChange={(value: DockerSection) => setSection(value)}>
                <TabsList variant="line" className="w-full">
                  {SECTIONS.map((item) => (
                    <TabsTrigger key={item.value} value={item.value} className="px-1 text-ui-xs">
                      {item.label}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>

              {section !== "containers" ? (
                <DockerResourceView kind={section} />
              ) : (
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
                        <ComposeButton
                          label="Up"
                          busy={composeBusy}
                          onClick={() => void composeUp()}
                        />
                        <ComposeButton
                          label="Down"
                          busy={composeBusy}
                          onClick={() => void composeDown()}
                        />
                        <ComposeButton
                          label="Build"
                          busy={composeBusy}
                          onClick={() => void composeBuild()}
                        />
                        <ComposeButton
                          label="Restart"
                          busy={composeBusy}
                          onClick={() => void composeRestart()}
                        />
                      </div>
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
                        className={cn(
                          "px-1.5 font-normal",
                          statsEnabled && "bg-bg-active text-fg-default",
                        )}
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
                          actionBusy={actionBusy}
                          onStart={(id) => void startContainer(id)}
                          onStop={(id) => void stopContainer(id)}
                          onRestart={(id) => void restartContainer(id)}
                          onLogs={(c) => openLogsTab(c)}
                          onExec={(c) => openExecTab(c)}
                          onRemove={askRemoveContainer}
                        />
                        <ContainerGroup
                          title="Other"
                          defaultOpen={false}
                          containers={otherContainers}
                          actionBusy={actionBusy}
                          onStart={(id) => void startContainer(id)}
                          onStop={(id) => void stopContainer(id)}
                          onRestart={(id) => void restartContainer(id)}
                          onLogs={(c) => openLogsTab(c)}
                          onExec={(c) => openExecTab(c)}
                          onRemove={askRemoveContainer}
                        />
                      </>
                    )}
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </ScrollArea>
      <ConfirmDockerAction request={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}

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
