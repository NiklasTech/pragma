import { useState } from "react";
import { CaretDown } from "@phosphor-icons/react";

import { findServerCommands } from "@/features/project-servers/commands";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/shared/components/ui/dropdown-menu";
import { IconButton } from "@/shared/components/ui/icon-button";
import { Input } from "@/shared/components/ui/input";
import { getIsWindows } from "@/shared/lib/shortcuts";
import type { RunConfig } from "@/shared/stores/runConfig";

import { commandFrom } from "./commandFrom";

interface CommandFieldProps {
  value: string;
  /** The repository the terminal opens in. */
  rootPath: string;
  onChange: (command: string) => void;
}

/** Any command, with the ones the project defines as suggestions. */
export function CommandField({ value, rootPath, onChange }: CommandFieldProps) {
  const [found, setFound] = useState<RunConfig[] | null>(null);

  return (
    <span className="flex items-center gap-1">
      <Input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="None, just a shell"
        spellCheck={false}
        className="h-8 min-w-0 flex-1 font-mono text-ui-xs"
      />
      <DropdownMenu
        onOpenChange={(open) => {
          if (open) void findServerCommands(rootPath, rootPath).then(setFound);
        }}
      >
        <DropdownMenuTrigger
          render={<IconButton icon={CaretDown} label="Commands of this project" />}
        />
        <DropdownMenuContent align="end" className="max-h-72 w-72 overflow-y-auto">
          {!found?.length && (
            <DropdownMenuItem disabled>
              {found ? "This project defines no commands" : "Looking for commands…"}
            </DropdownMenuItem>
          )}
          {found?.map((config) => {
            const command = commandFrom(config, rootPath, getIsWindows());
            return (
              <DropdownMenuItem key={command} title={command} onClick={() => onChange(command)}>
                <span className="min-w-0 flex-1 truncate">{config.name}</span>
                <span className="max-w-36 truncate font-mono text-ui-2xs text-fg-subtle">
                  {config.command}
                </span>
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}
