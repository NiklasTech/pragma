import { useEffect, useState } from "react";
import { Check } from "@phosphor-icons/react";
import { Button } from "@/shared/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/components/ui/dialog";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import { SegmentedControl } from "@/shared/components/ui/segmented-control";
import { Switch } from "@/shared/components/ui/switch";
import { Textarea } from "@/shared/components/ui/textarea";
import type { RunConfig } from "@/shared/stores/runConfig";
import {
  configFromForm,
  emptyForm,
  formFromConfig,
  type RunConfigForm,
  type RunConfigFormErrors,
} from "../lib/runConfigForm";

export interface RunConfigDialogTarget {
  /** `edit` changes `config`; `add` creates a new process, prefilled from `config` if given. */
  mode: "add" | "edit";
  config: RunConfig | null;
}

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return <p className="text-ui-xs text-status-error">{message}</p>;
}

/** Adds or edits a process: name, command, folder, environment, kind and start options. */
export function RunConfigDialog({
  target,
  takenNames,
  onSave,
  onClose,
}: {
  target: RunConfigDialogTarget | null;
  /** Names of the other processes, which a new or renamed one may not reuse. */
  takenNames: readonly string[];
  onSave: (config: RunConfig, mode: "add" | "edit") => void;
  onClose: () => void;
}) {
  const [form, setForm] = useState<RunConfigForm>(emptyForm);
  const [errors, setErrors] = useState<RunConfigFormErrors>({});

  useEffect(() => {
    if (!target) return;
    setForm(target.config ? formFromConfig(target.config) : emptyForm());
    setErrors({});
  }, [target]);

  const update = <K extends keyof RunConfigForm>(key: K, value: RunConfigForm[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const editing = target?.mode === "edit";

  const save = () => {
    if (!target) return;
    const base = editing
      ? target.config
      : target.config
        ? { ...target.config, id: undefined }
        : null;
    const result = configFromForm(form, base, takenNames);
    setErrors(result.errors);
    if (result.config) onSave(result.config, target.mode);
  };

  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{editing ? "Edit Process" : "Add Process"}</DialogTitle>
          <DialogDescription>
            The command runs in your shell, like in a terminal. Processes are saved in
            .pragma/run.json and shared with everyone who works on the project.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="run-config-name">Name</Label>
            <Input
              id="run-config-name"
              autoFocus
              value={form.name}
              aria-invalid={errors.name ? true : undefined}
              onChange={(event) => update("name", event.target.value)}
              placeholder="web"
            />
            <FieldError message={errors.name} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="run-config-command">Command</Label>
            <Input
              id="run-config-command"
              value={form.command}
              aria-invalid={errors.command ? true : undefined}
              onChange={(event) => update("command", event.target.value)}
              placeholder="The command that starts it"
              className="font-mono"
            />
            <FieldError message={errors.command} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="run-config-folder">Folder</Label>
            <Input
              id="run-config-folder"
              value={form.folder}
              onChange={(event) => update("folder", event.target.value)}
              placeholder="Project folder, or a subfolder like apps/web"
              className="font-mono"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="run-config-env">Environment</Label>
            <Textarea
              id="run-config-env"
              value={form.env}
              aria-invalid={errors.env ? true : undefined}
              onChange={(event) => update("env", event.target.value)}
              placeholder={"PORT=3000\nNODE_ENV=development"}
              className="font-mono"
              rows={3}
            />
            <FieldError message={errors.env} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="run-config-env-files">Env files</Label>
            <Input
              id="run-config-env-files"
              value={form.envFiles}
              onChange={(event) => update("envFiles", event.target.value)}
              placeholder=".env, .env.local"
              className="font-mono"
            />
            <p className="text-ui-xs text-fg-muted">
              Relative to the folder, loaded in order. The environment above wins.
            </p>
          </div>
          {takenNames.length > 0 && (
            <div className="space-y-1.5">
              <Label>Starts after</Label>
              <div className="flex flex-wrap gap-1.5">
                {takenNames.map((name) => {
                  const selected = form.dependsOn.includes(name);
                  return (
                    <Button
                      key={name}
                      type="button"
                      variant="outline"
                      size="xs"
                      aria-pressed={selected}
                      onClick={() =>
                        update(
                          "dependsOn",
                          selected
                            ? form.dependsOn.filter((dependency) => dependency !== name)
                            : [...form.dependsOn, name],
                        )
                      }
                      className="font-mono aria-pressed:bg-accent/10 aria-pressed:ring-accent/60"
                    >
                      {selected && <Check size={10} />}
                      {name}
                    </Button>
                  );
                })}
              </div>
              <p className="text-ui-xs text-fg-muted">
                These start first. A server must be up, a task must pass.
              </p>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SegmentedControl
              label="Kind"
              value={form.kind}
              onValueChange={(kind) => update("kind", kind)}
              options={[
                { value: "server", label: "Server" },
                { value: "task", label: "Task" },
              ]}
            />
            <div className="flex items-center gap-4">
              <label className="flex items-center gap-2 text-ui-sm text-fg-default">
                <Switch
                  size="sm"
                  checked={form.autostart}
                  onCheckedChange={(checked) => update("autostart", checked)}
                />
                Start with project
              </label>
              <label className="flex items-center gap-2 text-ui-sm text-fg-default">
                <Switch
                  size="sm"
                  checked={form.autoRestart}
                  onCheckedChange={(checked) => update("autoRestart", checked)}
                />
                Restart on crash
              </label>
            </div>
          </div>
          <DialogFooter className="mt-4">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">{editing ? "Save" : "Add"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
