import { useEffect, useRef } from "react";

import type { DockerContainer } from "@/shared/stores/docker";
import { useDockerDetails } from "@/shared/stores/dockerDetails";

const STATS_MS = 5000;

/** Samples CPU and memory of the running containers while the view shows stats. */
export function useContainerStats(enabled: boolean, containers: readonly DockerContainer[]) {
  const loadStats = useDockerDetails((s) => s.loadStats);
  const latest = useRef(containers);
  latest.current = containers;

  useEffect(() => {
    if (!enabled) {
      useDockerDetails.setState({ stats: {} });
      return;
    }
    let cancelled = false;
    let timer: number | undefined;
    // Each sample takes the engine about a second, so the next waits for the last.
    const sample = async () => {
      await loadStats(latest.current);
      if (!cancelled) timer = window.setTimeout(() => void sample(), STATS_MS);
    };
    void sample();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [enabled, loadStats]);
}
