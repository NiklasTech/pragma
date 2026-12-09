import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { Play, Spinner, Warning } from "@phosphor-icons/react";

import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { Button } from "@/shared/components/ui/button";
import { PanelEmptyState } from "@/shared/components/PanelEmptyState";
import type { RuntimeInfo } from "@/shared/stores/docker";
import { useDockerRuntimeStart, type RuntimeStart } from "@/shared/stores/dockerRuntimeStart";

function useElapsedSeconds(since: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (since === null) return;
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [since]);
  return since === null ? 0 : Math.max(0, Math.round((now - since) / 1000));
}

function StartProgress({ start }: { start: RuntimeStart }) {
  const seconds = useElapsedSeconds(start.startedAt);
  const label = start.runtime.label;
  return (
    <div className="flex items-center gap-2 text-ui-sm text-fg-muted">
      <Spinner size={14} className="animate-spin" />
      <span>
        {start.phase === "starting"
          ? `Starting ${label}`
          : `Waiting for ${label}'s engine to answer`}
        {seconds > 0 ? ` · ${seconds} s` : ""}
      </span>
    </div>
  );
}

/** The Docker view while no engine answers: start an installed runtime, or say none was found. */
export function DockerUnavailable({ runtime }: { runtime: RuntimeInfo }) {
  const { start, error, startRuntime } = useDockerRuntimeStart(
    useShallow((s) => ({ start: s.start, error: s.error, startRuntime: s.startRuntime })),
  );
  const installed = runtime.installed_runtimes;

  if (installed.length === 0) {
    return (
      <PanelEmptyState
        icon={Warning}
        title="Docker not available"
        description="No container runtime was found. Install Docker Desktop, OrbStack, Colima, Rancher Desktop or Podman."
      >
        {runtime.daemon_error && (
          <Alert variant="destructive" className="w-full text-left">
            <Warning size={16} />
            <AlertDescription className="text-ui-base">{runtime.daemon_error}</AlertDescription>
          </Alert>
        )}
      </PanelEmptyState>
    );
  }

  return (
    <PanelEmptyState
      icon={Warning}
      title="Container runtime stopped"
      description={
        installed.length === 1
          ? `${installed[0].label} is installed but not running.`
          : "Start one of your container runtimes to see its containers."
      }
    >
      {start ? (
        <StartProgress start={start} />
      ) : (
        installed.map((item, index) => (
          <Button
            key={item.id}
            variant={index === 0 ? "default" : "outline"}
            size="sm"
            onClick={() => void startRuntime(item)}
          >
            <Play size={12} weight="fill" />
            Start {item.label}
          </Button>
        ))
      )}
      {error && !start && (
        <Alert variant="destructive" className="w-full text-left">
          <Warning size={16} />
          <AlertDescription className="text-ui-base whitespace-pre-wrap">{error}</AlertDescription>
        </Alert>
      )}
    </PanelEmptyState>
  );
}
