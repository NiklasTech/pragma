import { FloppyDisk } from "@phosphor-icons/react";

import { DropdownMenuItem } from "@/shared/components/ui/dropdown-menu";
import { ICON_SIZE } from "@/shared/components/ui/icon-button";

import { LayoutMenuItems } from "./templates/LayoutMenuItems";

interface SavedLayoutsItemsProps {
  canSave: boolean;
  onSave: () => void;
}

/// The layouts part of the pane layout menu: open or build a layout, or save the tab as one.
export function SavedLayoutsItems({ canSave, onSave }: SavedLayoutsItemsProps) {
  return (
    <>
      <LayoutMenuItems />
      <DropdownMenuItem disabled={!canSave} onClick={onSave}>
        <FloppyDisk size={ICON_SIZE.sm} />
        Save tab as layout…
      </DropdownMenuItem>
    </>
  );
}
