import { useState } from "react";
import { toast } from "sonner";
import { Play, Spinner } from "@phosphor-icons/react";
import { Button } from "@/shared/components/ui/button";
import { startAllServers } from "@/shared/stores/runStack";

/** Starts every server of the project that is not running yet, after what each one waits for. */
export function StartAllButton({ disabled }: { disabled: boolean }) {
  const [busy, setBusy] = useState(false);

  const startAll = async () => {
    setBusy(true);
    try {
      const result = await startAllServers();
      if (!result.ok) toast.error(result.error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button
      variant="ghost"
      size="xs"
      disabled={disabled || busy}
      onClick={() => void startAll()}
      title="Start every server that is not running, each after the processes it waits for"
      className="h-5 gap-1 px-1.5 font-mono"
    >
      {busy ? <Spinner size={10} className="animate-spin" /> : <Play size={10} />}
      start all
    </Button>
  );
}
