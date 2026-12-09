import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Terminal } from "@phosphor-icons/react";

import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import {
  OverlaySheet,
  OverlaySheetContent,
  OverlaySheetHeader,
  OverlaySheetTitle,
} from "@/shared/components/ui/overlay-sheet";
import { Switch } from "@/shared/components/ui/switch";
import { useDockerStore } from "@/shared/stores/docker";
import { useDockerDetails, type ContainerRef } from "@/shared/stores/dockerDetails";
import { filterLogLines } from "./logLines";

const LINES = 1000;
const FOLLOW_MS = 2000;

function useContainerLog(container: ContainerRef, follow: boolean, timestamps: boolean) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const log = await invoke<string>("docker_container_logs", {
          req: { id: container.id, lines: LINES, timestamps },
        });
        if (!cancelled) {
          setText(log);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) setError(String(err));
      }
    };
    void load();
    const interval = follow ? window.setInterval(() => void load(), FOLLOW_MS) : undefined;
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [container.id, follow, timestamps]);

  return { text, error };
}

function LogView({ container }: { container: ContainerRef }) {
  const [follow, setFollow] = useState(true);
  const [timestamps, setTimestamps] = useState(false);
  const [query, setQuery] = useState("");
  const { text, error } = useContainerLog(container, follow, timestamps);
  const { lines, total } = useMemo(() => filterLogLines(text, query), [text, query]);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (follow) end.current?.scrollIntoView({ block: "end" });
  }, [follow, lines]);

  const openInTerminal = () => {
    const known = useDockerStore.getState().containers.find((c) => c.id === container.id);
    if (known) useDockerStore.getState().openLogsTab(known);
  };

  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-border px-5.5 pb-3">
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search the log"
          aria-label="Search the log"
          className="h-7 max-w-[260px] flex-1"
        />
        <label className="flex items-center gap-1.5 text-ui-xs text-fg-muted">
          Follow
          <Switch size="sm" checked={follow} onCheckedChange={setFollow} />
        </label>
        <label className="flex items-center gap-1.5 text-ui-xs text-fg-muted">
          Timestamps
          <Switch size="sm" checked={timestamps} onCheckedChange={setTimestamps} />
        </label>
        <span className="text-ui-xs text-fg-subtle tabular-nums">
          {query ? `${lines.length} of ${total} lines` : `${total} lines`}
        </span>
        <Button variant="ghost" size="xs" className="ml-auto" onClick={openInTerminal}>
          <Terminal size={12} />
          Open in terminal
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-5.5 py-3">
        {error ? (
          <p className="text-ui-sm text-status-error">{error}</p>
        ) : lines.length === 0 ? (
          <p className="text-ui-sm text-fg-muted">
            {query ? "No line matches the search." : "The log is empty."}
          </p>
        ) : (
          <pre className="font-mono text-ui-xs leading-relaxed whitespace-pre-wrap text-fg-default">
            {lines.join("\n")}
          </pre>
        )}
        <div ref={end} />
      </div>
    </>
  );
}

/** A container's log beside the code, with follow, search and timestamps. */
export function ContainerLogsSheet() {
  const container = useDockerDetails((s) => s.logs);
  const showLogs = useDockerDetails((s) => s.showLogs);

  return (
    <OverlaySheet open={container !== null} onOpenChange={(open) => !open && showLogs(null)}>
      <OverlaySheetContent placement="right">
        <OverlaySheetHeader>
          <OverlaySheetTitle className="truncate">Logs: {container?.name ?? ""}</OverlaySheetTitle>
        </OverlaySheetHeader>
        {container && <LogView key={container.id} container={container} />}
      </OverlaySheetContent>
    </OverlaySheet>
  );
}
