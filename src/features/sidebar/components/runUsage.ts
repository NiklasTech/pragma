import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

export interface RunUsage {
  processId: string;
  cpuPercent: number;
  memoryBytes: number;
}

const POLL_MS = 2000;

/** `12% · 148 MB` for a process and everything it started. */
export function formatUsage(usage: Pick<RunUsage, "cpuPercent" | "memoryBytes">): string {
  const cpu = `${Math.round(usage.cpuPercent)}%`;
  const mb = usage.memoryBytes / (1024 * 1024);
  const memory = mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`;
  return `${cpu} · ${memory}`;
}

/** CPU and memory of the running processes, read every two seconds while any runs. */
export function useRunUsage(anyRunning: boolean): Record<string, RunUsage> {
  const [usage, setUsage] = useState<Record<string, RunUsage>>({});

  useEffect(() => {
    if (!anyRunning) {
      setUsage({});
      return;
    }
    let live = true;
    const read = () => {
      invoke<RunUsage[]>("run_usage")
        .then((rows) => {
          if (live) setUsage(Object.fromEntries(rows.map((row) => [row.processId, row])));
        })
        .catch(() => {});
    };
    read();
    const timer = setInterval(read, POLL_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [anyRunning]);

  return usage;
}
