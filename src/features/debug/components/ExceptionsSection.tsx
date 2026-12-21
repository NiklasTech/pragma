import { Switch } from "@/shared/components/ui/switch";
import { useDebugExceptions, type ExceptionMode } from "../exceptionBreakpoints";
import { SectionLabel } from "@/shared/components/SectionLabel";

const CHOICES: { key: keyof ExceptionMode; label: string; missing: string }[] = [
  {
    key: "uncaught",
    label: "Uncaught exceptions",
    missing: "This debugger cannot stop at uncaught exceptions.",
  },
  { key: "all", label: "All exceptions", missing: "This debugger cannot stop at every exception." },
];

/** Switches for stopping at uncaught or at all exceptions. */
export function ExceptionsSection() {
  const mode = useDebugExceptions((state) => state.mode);
  const support = useDebugExceptions((state) => state.support);
  const setMode = useDebugExceptions((state) => state.setMode);

  return (
    <div className="space-y-1.5">
      <SectionLabel title="Stop on" />
      {CHOICES.map((choice) => {
        const unsupported = support !== null && !support[choice.key];
        return (
          <label
            key={choice.key}
            title={unsupported ? choice.missing : undefined}
            className="flex items-center justify-between gap-2 px-1 text-ui-xs text-fg-default has-disabled:text-fg-muted"
          >
            {choice.label}
            <Switch
              size="sm"
              checked={mode[choice.key]}
              disabled={unsupported}
              onCheckedChange={(checked) => void setMode({ ...mode, [choice.key]: checked })}
            />
          </label>
        );
      })}
    </div>
  );
}
