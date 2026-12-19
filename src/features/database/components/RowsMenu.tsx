import { DotsThree } from "@phosphor-icons/react";

import { Button } from "@/shared/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/components/ui/dropdown-menu";
import { ICON_SIZE } from "@/shared/components/ui/icon-button";

import { EXPORT_FORMATS } from "../exportRows";
import type { ExportFormat } from "../types";

/** Export of the rows shown and, for tables, import of a CSV file. */
export function RowsMenu({
  disabled = false,
  onExport,
  onImport,
}: {
  disabled?: boolean;
  onExport: (format: ExportFormat) => void;
  onImport?: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Export and import"
            title="Export and import"
            disabled={disabled}
          >
            <DotsThree size={ICON_SIZE.md} weight="bold" />
          </Button>
        }
      />
      <DropdownMenuContent align="end" className="min-w-[220px]">
        {EXPORT_FORMATS.map((format) => (
          <DropdownMenuItem key={format.value} onClick={() => onExport(format.value)}>
            Export as {format.label}...
          </DropdownMenuItem>
        ))}
        {onImport && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={onImport}>Import CSV...</DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
