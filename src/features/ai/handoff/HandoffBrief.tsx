import { useEffect, useState } from "react";
import { toast } from "sonner";

import { AgentMark } from "@/shared/components/ui/agent-mark";
import { Button } from "@/shared/components/ui/button";
import { Textarea } from "@/shared/components/ui/textarea";
import { errorText } from "@/shared/lib/errorText";
import type { ChatSession, CLIManifest } from "@/shared/stores/ai";

import { composeBrief, loadBriefSource } from "./brief";
import { handOverToCli } from "./handOver";

/** The brief for another CLI, to read and edit before it starts in this pane. */
export function HandoffBrief({
  paneRootPath,
  leafId,
  session,
  fromName,
  manifest,
  onBack,
}: {
  paneRootPath: string;
  leafId: string;
  session: ChatSession;
  fromName: string;
  manifest: CLIManifest;
  onBack: () => void;
}) {
  const [brief, setBrief] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void loadBriefSource(session, fromName, manifest.name).then((source) => {
      if (live) setBrief(composeBrief(source));
    });
    return () => {
      live = false;
    };
  }, [session, fromName, manifest.name]);

  const start = () => {
    if (!brief?.trim()) return;
    setBusy(true);
    void handOverToCli(paneRootPath, leafId, session, fromName, manifest, brief.trim())
      .catch((error: unknown) =>
        toast.error(error instanceof Error ? error.message : errorText(error)),
      )
      .finally(() => setBusy(false));
  };

  return (
    <>
      <div className="flex items-center gap-2">
        <AgentMark agentId={manifest.id} name={manifest.name} />
        <span className="font-semibold text-fg-default">Brief for {manifest.name}</span>
        <span className="truncate text-fg-subtle">its first prompt, edit it as you like</span>
      </div>

      {brief === null ? (
        <span className="text-fg-muted">Reading the session and its changes…</span>
      ) : (
        <Textarea
          aria-label={`Brief for ${manifest.name}`}
          value={brief}
          onChange={(event) => setBrief(event.target.value)}
          className="max-h-72 min-h-40 font-mono text-ui-xs"
        />
      )}

      <div className="flex items-center gap-2">
        <Button size="sm" disabled={busy || !brief?.trim()} onClick={start}>
          Start {manifest.name}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onBack}>
          Back
        </Button>
        <span className="ml-auto truncate text-fg-subtle">same folder, {fromName} stops here</span>
      </div>
    </>
  );
}
