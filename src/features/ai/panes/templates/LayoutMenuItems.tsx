import { SquareHalf, SquaresFour } from "@phosphor-icons/react";

import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/shared/components/ui/dropdown-menu";
import { ICON_SIZE } from "@/shared/components/ui/icon-button";
import { useFileExplorerStore } from "@/shared/stores/fileExplorer";
import { useOverlayStore } from "@/shared/stores/overlays";

import { presetPaneCount } from "../layoutPresets";
import { openLayoutPreset } from "../openLayoutPreset";
import { useLayoutTemplates } from "../projectTemplates";

/** The saved layouts in a menu: a click opens one as a new tab. */
export function LayoutMenuItems() {
  const rootPath = useFileExplorerStore((state) => state.rootPath);
  const { own, project } = useLayoutTemplates(rootPath);
  if (!rootPath) return null;

  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuLabel>Layouts</DropdownMenuLabel>
        {[...own, ...project].map((template) => (
          <DropdownMenuItem
            key={template.id}
            onClick={() => void openLayoutPreset(rootPath, template)}
          >
            <SquareHalf size={ICON_SIZE.sm} />
            <span className="min-w-0 flex-1 truncate">{template.name}</span>
            <span className="text-ui-2xs text-fg-subtle tabular-nums">
              {presetPaneCount(template.layout)}
            </span>
          </DropdownMenuItem>
        ))}
        <DropdownMenuItem onClick={() => useOverlayStore.getState().open("layouts")}>
          <SquaresFour size={ICON_SIZE.sm} />
          Build a layout…
        </DropdownMenuItem>
      </DropdownMenuGroup>
    </>
  );
}
