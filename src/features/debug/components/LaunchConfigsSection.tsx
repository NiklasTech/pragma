import { useEffect, useState } from "react";
import { Play } from "@phosphor-icons/react";

import { IconButton } from "@/shared/components/ui/icon-button";
import { useEditorStore } from "@/shared/stores/editor";
import { useRunConfigStore } from "@/shared/stores/runConfig";
import { loadLaunchConfigs, startLaunchConfig, type LaunchEntry } from "../launchConfigs";
import { useDebugStore } from "../store";
import { SectionLabel } from "@/shared/components/SectionLabel";

/** The configurations of `.vscode/launch.json`, each with a start button or the reason it has none. */
export function LaunchConfigsSection() {
  const workspaceRoot = useRunConfigStore((state) => state.workspaceRoot);
  const activeTabId = useEditorStore((state) => state.activeTabId);
  const busy = useDebugStore((state) => state.status === "running" || state.status === "starting");
  const [entries, setEntries] = useState<LaunchEntry[]>([]);

  useEffect(() => {
    if (!workspaceRoot) {
      setEntries([]);
      return;
    }
    let cancelled = false;
    loadLaunchConfigs(workspaceRoot)
      .then((list) => !cancelled && setEntries(list))
      .catch(() => !cancelled && setEntries([]));
    return () => {
      cancelled = true;
    };
  }, [workspaceRoot, activeTabId]);

  if (entries.length === 0) return null;

  return (
    <div className="space-y-1.5">
      <SectionLabel title="launch.json" count={entries.length} />
      <div className="space-y-0.5">
        {entries.map((entry) => (
          <div
            key={entry.name}
            className="flex items-center gap-2 rounded-md px-1 py-0.5 hover:bg-bg-hover"
          >
            <div className="min-w-0 flex-1">
              <div
                className={
                  entry.config
                    ? "truncate text-ui-xs text-fg-default"
                    : "truncate text-ui-xs text-fg-muted"
                }
              >
                {entry.name}
              </div>
              {entry.reason ? (
                <div className="text-ui-xs text-fg-subtle">{entry.reason}</div>
              ) : (
                entry.preLaunchTask && (
                  <div className="truncate text-ui-xs text-fg-subtle">
                    Runs {entry.preLaunchTask} first
                  </div>
                )
              )}
            </div>
            {entry.config && (
              <IconButton
                icon={Play}
                label={`Debug ${entry.name}`}
                size="sm"
                disabled={busy}
                onClick={() => void startLaunchConfig(entry.name)}
              />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
