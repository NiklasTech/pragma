import type { Icon } from "@phosphor-icons/react";
import { FileText, MagnifyingGlass, Robot } from "@phosphor-icons/react";

import { Button } from "@/shared/components/ui/button";
import { PragmaMark } from "@/shared/components/PragmaMark";
import { useSettingsStore } from "@/shared/stores/settings";
import { useOverlayStore } from "@/shared/stores/overlays";
import { useOpenFile } from "@/features/editor/hooks/useOpenFile";
import { formatShortcut, getIsMac, type ShortcutActionId } from "@/shared/lib/shortcuts";
import { Kbd } from "@/shared/components/ui/kbd";
import { useUiModeStore } from "@/shared/mode";

interface StartAction {
  label: string;
  hint: string;
  icon: Icon;
  shortcut?: ShortcutActionId;
  run: () => void;
}

export function EditorEmptyState() {
  const shortcuts = useSettingsStore((s) => s.shortcuts);
  const openFile = useOpenFile();
  const openOverlay = useOverlayStore((s) => s.open);
  const setUiMode = useUiModeStore((s) => s.setUiMode);
  const isMac = getIsMac();

  const actions: StartAction[] = [
    {
      label: "Go to file",
      hint: "Jump to any file in this folder",
      icon: MagnifyingGlass,
      shortcut: "file.goToFile",
      run: () => openOverlay("goTo"),
    },
    {
      label: "Open file",
      hint: "Pick a file from disk",
      icon: FileText,
      shortcut: "file.open",
      run: openFile,
    },
    {
      label: "Ask an agent",
      hint: "Let Pragma plan and write the change",
      icon: Robot,
      run: () => setUiMode("agents"),
    },
  ];

  return (
    <div className="flex h-full w-full overflow-y-auto p-4 select-none">
      <div className="m-auto flex w-full max-w-[360px] flex-col gap-5">
        <div className="flex flex-col items-center gap-2 text-center">
          <PragmaMark className="size-9 text-fg-default opacity-80" />
          <p className="text-ui-md font-semibold text-fg-default">Nothing open yet</p>
          <p className="text-ui-sm text-fg-subtle">Pick a starting point.</p>
        </div>

        <div className="flex flex-col gap-1.5">
          {actions.map((action) => (
            <Button
              variant="secondary"
              key={action.label}
              onClick={action.run}
              className="group justify-start gap-3 px-3 py-2.5 text-left h-auto whitespace-normal font-normal"
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-accent-subtle text-primary">
                <action.icon size={16} />
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-ui-sm font-medium text-fg-default">{action.label}</span>
                <span className="truncate text-ui-xs text-fg-subtle">{action.hint}</span>
              </span>
              {action.shortcut && (
                <Kbd className="shrink-0">{formatShortcut(shortcuts[action.shortcut], isMac)}</Kbd>
              )}
            </Button>
          ))}
        </div>
      </div>
    </div>
  );
}
