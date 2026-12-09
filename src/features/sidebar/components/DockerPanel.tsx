import { useShallow } from "zustand/react/shallow";
import { useEffect, useState } from "react";
import { ArrowClockwise, Spinner, Warning } from "@phosphor-icons/react";
import { Button } from "@/shared/components/ui/button";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { ScrollArea } from "@/shared/components/ui/scroll-area";
import { Tabs, TabsList, TabsTrigger } from "@/shared/components/ui/tabs";
import { PanelHeader } from "@/shared/components/PanelHeader";
import { PanelEmptyState } from "@/shared/components/PanelEmptyState";
import { useDockerStore, type DockerContainer } from "@/shared/stores/docker";
import { useDockerDetails } from "@/shared/stores/dockerDetails";
import { useDockerResources, type DockerListKind } from "@/shared/stores/dockerResources";
import { ConfirmDockerAction, type DockerConfirmRequest } from "./docker/ConfirmDockerAction";
import { ContainerDetailsSheet } from "./docker/ContainerDetailsSheet";
import { ContainerLogsSheet } from "./docker/ContainerLogsSheet";
import { ContainersSection } from "./docker/ContainersSection";
import { DockerResourceView } from "./docker/DockerResourceView";
import { DockerUnavailable } from "./docker/DockerUnavailable";

type DockerSection = "containers" | DockerListKind;

const SECTIONS: { value: DockerSection; label: string }[] = [
  { value: "containers", label: "Containers" },
  { value: "image", label: "Images" },
  { value: "volume", label: "Volumes" },
  { value: "network", label: "Networks" },
];

export function DockerPanel() {
  const { containers, runtime, isLoading, runtimeLoading, error, workspaceRoot } = useDockerStore(
    useShallow((s) => ({
      containers: s.containers,
      runtime: s.runtime,
      isLoading: s.isLoading,
      runtimeLoading: s.runtimeLoading,
      error: s.error,
      workspaceRoot: s.workspaceRoot,
    })),
  );
  const loadContainers = useDockerStore((s) => s.loadContainers);
  const loadRuntimeInfo = useDockerStore((s) => s.loadRuntimeInfo);
  const detailsError = useDockerDetails((s) => s.error);
  const { resourceError, loadResources, removeResource } = useDockerResources(
    useShallow((s) => ({
      resourceError: s.error,
      loadResources: s.load,
      removeResource: s.remove,
    })),
  );

  const [section, setSection] = useState<DockerSection>("containers");
  const [confirm, setConfirm] = useState<DockerConfirmRequest | null>(null);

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

  const shownError = error ?? resourceError ?? detailsError;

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

              {shownError && (
                <Alert variant="destructive">
                  <Warning size={16} />
                  <AlertDescription className="text-ui-base">{shownError}</AlertDescription>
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

              {section === "containers" ? (
                <ContainersSection
                  runtime={runtime}
                  onConfirm={setConfirm}
                  onRemove={askRemoveContainer}
                />
              ) : (
                <DockerResourceView kind={section} />
              )}
            </>
          )}
        </div>
      </ScrollArea>
      <ConfirmDockerAction request={confirm} onClose={() => setConfirm(null)} />
      <ContainerLogsSheet />
      <ContainerDetailsSheet />
    </div>
  );
}
