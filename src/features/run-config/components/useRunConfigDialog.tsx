import { useState } from "react";
import { useRunConfigStore, type RunConfig } from "@/shared/stores/runConfig";
import { RunConfigDialog, type RunConfigDialogTarget } from "./RunConfigDialog";

/** The add/edit process dialog with its state; render `dialog` once and call the openers. */
export function useRunConfigDialog() {
  const [target, setTarget] = useState<RunConfigDialogTarget | null>(null);
  const configs = useRunConfigStore((s) => s.configs);

  const editedId = target?.mode === "edit" ? target.config?.id : undefined;
  const takenNames = configs.filter((c) => c.id !== editedId).map((c) => c.name);

  const save = (config: RunConfig, mode: "add" | "edit") => {
    const store = useRunConfigStore.getState();
    if (mode === "edit" && config.id) store.updateConfig(config.id, config);
    else store.addConfig(config);
    setTarget(null);
  };

  return {
    openAdd: () => setTarget({ mode: "add", config: null }),
    openEdit: (config: RunConfig) => setTarget({ mode: "edit", config }),
    openDuplicate: (config: RunConfig) =>
      setTarget({ mode: "add", config: { ...config, name: `${config.name} copy` } }),
    dialog: (
      <RunConfigDialog
        target={target}
        takenNames={takenNames}
        onSave={save}
        onClose={() => setTarget(null)}
      />
    ),
  };
}
