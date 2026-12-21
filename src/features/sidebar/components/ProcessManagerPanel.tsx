import { useShallow } from "zustand/react/shallow";
import { useEffect, useMemo } from "react";
import type { Icon } from "@phosphor-icons/react";
import {
  ArrowClockwise,
  Circle,
  Copy,
  PencilSimple,
  Play,
  Plus,
  Spinner,
  Stop,
  Terminal,
  Trash,
  Warning,
} from "@phosphor-icons/react";
import { Button } from "@/shared/components/ui/button";
import { ScrollArea } from "@/shared/components/ui/scroll-area";
import { Switch } from "@/shared/components/ui/switch";
import { PanelHeader } from "@/shared/components/PanelHeader";
import { PanelEmptyState } from "@/shared/components/PanelEmptyState";
import { cn } from "@/shared/lib/utils";
import { useLayoutStore } from "@/shared/layout/store";
import { useTerminalStore } from "@/shared/stores/terminal";
import { resolveDefaultTerminalPanelId } from "@/shared/lib/terminal-panels";
import {
  useRunConfigStore,
  type RunConfig,
  type RunProcess,
  type RunStatus,
} from "@/shared/stores/runConfig";
import { otherRepositoryProcesses, repositoryProcesses } from "@/shared/stores/runProcesses";
import { OtherRepositoryProcesses } from "./OtherRepositoryProcesses";
import { DetectedConfigs } from "./DetectedConfigs";
import { useRunConfigDialog } from "@/features/run-config/components";
import { findConfigStatus, taskResult } from "./processConfigs";
import { ServerUrlLink } from "./ServerUrlLink";
import { formatUsage, useRunUsage, type RunUsage } from "./runUsage";
import { TaskResultLabel } from "./TaskResultLabel";
import { StartAllButton } from "./StartAllButton";
import { startWithDependencies } from "@/shared/stores/runStack";
import { toast } from "sonner";

function StatusDot({ status }: { status: RunStatus }) {
  const colorClass =
    status === "running"
      ? "text-status-success"
      : status === "failed"
        ? "text-status-error"
        : "text-fg-muted";
  return <Circle size={6} weight="fill" className={cn("shrink-0", colorClass)} />;
}

function ConfigStatus({ status }: { status: RunStatus }) {
  if (status === "running") {
    return <span className="text-ui-xs text-status-success">running</span>;
  }
  if (status === "failed") {
    return <span className="text-ui-xs text-status-error">failed</span>;
  }
  return <span className="text-ui-xs text-fg-muted">stopped</span>;
}

function ProcessActionButton({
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

function SavedConfigRow({
  config,
  status,
  activeProcessId,
  processId,
  url,
  rootPath,
  last,
  usage,
  onStart,
  onStop,
  onRestart,
  onToggleAutoRestart,
  onRemove,
  onOpenLogs,
  onEdit,
  onDuplicate,
}: {
  config: RunConfig;
  status: RunStatus;
  activeProcessId: string | null;
  processId: string | undefined;
  url: string | undefined;
  rootPath: string;
  last: RunProcess | undefined;
  usage: RunUsage | undefined;
  onStart: () => void;
  onStop: () => void;
  onRestart: () => void;
  onToggleAutoRestart: () => void;
  onRemove: () => void;
  onOpenLogs: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
}) {
  const isRunning = status === "running";
  const isActive = processId !== undefined && activeProcessId === processId;
  const result = config.kind === "task" ? taskResult(last) : null;

  return (
    <div
      className={cn(
        "group flex flex-col gap-1 rounded-md px-2 py-1.5",
        isActive ? "bg-bg-active" : "hover:bg-bg-hover",
      )}
    >
      <div className="flex items-center gap-2 min-w-0">
        <StatusDot status={status} />
        <span className="truncate text-ui-sm font-medium text-fg-default" title={config.name}>
          {config.name}
        </span>
        {result ? <TaskResultLabel result={result} /> : <ConfigStatus status={status} />}
        {isRunning && usage && (
          <span className="ml-auto shrink-0 text-ui-xs tabular-nums text-fg-muted">
            {formatUsage(usage)}
          </span>
        )}
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-ui-xs text-fg-muted" title={config.command}>
          {config.command}
        </span>
      </div>
      {config.dependsOn && config.dependsOn.length > 0 && (
        <span className="truncate font-mono text-ui-xs text-fg-muted">
          after {config.dependsOn.join(", ")}
        </span>
      )}
      {isRunning && url && <ServerUrlLink url={url} rootPath={rootPath} />}
      <div className="flex items-center justify-between gap-1">
        <div className="flex items-center gap-1">
          {isRunning ? (
            <>
              <ProcessActionButton icon={Stop} title="Stop" busy={false} onClick={onStop} />
              <ProcessActionButton
                icon={ArrowClockwise}
                title="Restart"
                busy={false}
                onClick={onRestart}
              />
            </>
          ) : (
            <ProcessActionButton icon={Play} title="Start" busy={false} onClick={onStart} />
          )}
          <ProcessActionButton icon={Terminal} title="Logs" busy={false} onClick={onOpenLogs} />
          <ProcessActionButton icon={PencilSimple} title="Edit" busy={false} onClick={onEdit} />
          <ProcessActionButton icon={Copy} title="Duplicate" busy={false} onClick={onDuplicate} />
          <ProcessActionButton icon={Trash} title="Remove" busy={false} onClick={onRemove} />
        </div>
        <label className="flex items-center gap-1.5 text-ui-xs text-fg-muted">
          <Switch
            checked={config.autoRestart}
            onCheckedChange={onToggleAutoRestart}
            className="scale-75"
          />
          Restart
        </label>
      </div>
    </div>
  );
}

export function ProcessManagerPanel() {
  const {
    configs,
    detectedConfigs,
    processes,
    activeProcessId,
    workspaceRoot,
    isLoading,
    isDetecting,
    detectConfigs,
    stopProcess,
    restartProcess,
    setActiveProcess,
    removeConfig,
    updateConfig,
    acceptDetectedConfig,
    rejectDetectedConfig,
  } = useRunConfigStore(
    useShallow((s) => ({
      configs: s.configs,
      detectedConfigs: s.detectedConfigs,
      processes: s.processes,
      activeProcessId: s.activeProcessId,
      workspaceRoot: s.workspaceRoot,
      isLoading: s.isLoading,
      isDetecting: s.isDetecting,
      detectConfigs: s.detectConfigs,
      stopProcess: s.stopProcess,
      restartProcess: s.restartProcess,
      setActiveProcess: s.setActiveProcess,
      removeConfig: s.removeConfig,
      updateConfig: s.updateConfig,
      acceptDetectedConfig: s.acceptDetectedConfig,
      rejectDetectedConfig: s.rejectDetectedConfig,
    })),
  );
  const { terminal, setTerminalMode } = useLayoutStore(
    useShallow((s) => ({ terminal: s.terminal, setTerminalMode: s.setTerminalMode })),
  );
  const { addRunSession } = useTerminalStore(
    useShallow((s) => ({ addRunSession: s.addRunSession })),
  );

  useEffect(() => {
    if (!workspaceRoot) return;
    void detectConfigs();
  }, [workspaceRoot, detectConfigs]);

  const ownProcesses = useMemo(
    () => repositoryProcesses(processes, workspaceRoot),
    [processes, workspaceRoot],
  );
  const usage = useRunUsage(ownProcesses.some((p) => p.status === "running"));
  const otherProcesses = useMemo(
    () => otherRepositoryProcesses(processes, workspaceRoot),
    [processes, workspaceRoot],
  );

  const openLogs = (process: RunProcess) => {
    setActiveProcess(process.id);
    if (terminal.mode === "hidden") setTerminalMode("docked-bottom");
    addRunSession(process.id, process.configName, process.command, resolveDefaultTerminalPanelId());
  };

  const configDialog = useRunConfigDialog();

  const startAndShow = async (config: RunConfig) => {
    const result = await startWithDependencies(config);
    if (!result.ok && result.failed !== config.name) toast.error(result.error);
    const processId = result.started.get(config.name);
    if (!processId) return;
    if (terminal.mode === "hidden") setTerminalMode("docked-bottom");
    addRunSession(processId, config.name, config.command, resolveDefaultTerminalPanelId());
  };

  const refresh = () => {
    void detectConfigs();
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader
        title={
          configs.length > 0
            ? `${configs.length} configuration${configs.length === 1 ? "" : "s"}`
            : undefined
        }
        actions={
          <>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Add process"
              onClick={configDialog.openAdd}
              disabled={!workspaceRoot}
              title="Add process"
              className="text-fg-muted sm:size-7"
            >
              <Plus size={12} />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Refresh"
              onClick={refresh}
              disabled={isDetecting}
              title="Refresh"
              className="text-fg-muted sm:size-7"
            >
              {isDetecting ? (
                <Spinner size={12} className="animate-spin" />
              ) : (
                <ArrowClockwise size={12} />
              )}
            </Button>
          </>
        }
      />

      <ScrollArea className="flex-1 min-h-0">
        <div className="space-y-3 p-2">
          {isLoading ? (
            <div className="flex items-center justify-center py-6">
              <Spinner size={18} className="animate-spin text-fg-muted" />
            </div>
          ) : !workspaceRoot ? (
            <PanelEmptyState
              icon={Warning}
              title="Open a workspace"
              description="Open a workspace to detect and manage processes."
            />
          ) : (
            <>
              <DetectedConfigs
                configs={detectedConfigs}
                processes={ownProcesses}
                usage={usage}
                rootPath={workspaceRoot}
                onRun={(config) => void startAndShow(config)}
                onStop={(processId) => void stopProcess(processId)}
                onAccept={acceptDetectedConfig}
                onReject={rejectDetectedConfig}
              />

              <div className="space-y-2">
                <div className="flex items-center justify-between px-1">
                  <span className="text-ui-xs font-semibold uppercase tracking-wider text-fg-muted">
                    Configurations
                  </span>
                  <div className="flex items-center gap-1">
                    {configs.filter((c) => c.kind !== "task").length > 1 && (
                      <StartAllButton disabled={!workspaceRoot} />
                    )}
                    <span className="text-ui-xs text-fg-muted">{configs.length}</span>
                  </div>
                </div>
                {configs.length === 0 && detectedConfigs.length === 0 ? (
                  <PanelEmptyState
                    icon={Terminal}
                    title="No processes configured"
                    description="Pick a detected one above, or add your own with the + button."
                    className="py-4"
                  />
                ) : (
                  <div className="space-y-0.5">
                    {configs.map((config) => {
                      const { status, processId, url, last } = findConfigStatus(
                        config,
                        ownProcesses,
                      );
                      return (
                        <SavedConfigRow
                          key={config.id ?? config.name}
                          config={config}
                          status={status}
                          activeProcessId={activeProcessId}
                          processId={processId}
                          url={url}
                          rootPath={workspaceRoot}
                          last={last}
                          usage={processId ? usage[processId] : undefined}
                          onStart={() => void startAndShow(config)}
                          onStop={() => processId && stopProcess(processId)}
                          onRestart={() => processId && restartProcess(processId)}
                          onToggleAutoRestart={() =>
                            config.id &&
                            updateConfig(config.id, { autoRestart: !config.autoRestart })
                          }
                          onRemove={() => config.id && removeConfig(config.id)}
                          onEdit={() => configDialog.openEdit(config)}
                          onDuplicate={() => configDialog.openDuplicate(config)}
                          onOpenLogs={() => {
                            if (processId) {
                              setActiveProcess(processId);
                              if (terminal.mode === "hidden") {
                                setTerminalMode("docked-bottom");
                              }
                              addRunSession(
                                processId,
                                config.name,
                                config.command,
                                resolveDefaultTerminalPanelId(),
                              );
                            } else {
                              setActiveProcess(null);
                            }
                          }}
                        />
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
          <OtherRepositoryProcesses
            processes={otherProcesses}
            onStop={(processId) => void stopProcess(processId)}
            onOpenLogs={openLogs}
          />
        </div>
      </ScrollArea>
      {configDialog.dialog}
    </div>
  );
}
