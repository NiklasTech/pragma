import { useState } from "react";
import { Spinner } from "@phosphor-icons/react";
import { toast } from "sonner";
import type { SQLDialect } from "@codemirror/lang-sql";

import { menuShortcut } from "@/shared/components/ui/action-menu";
import { Button } from "@/shared/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/components/ui/dialog";
import { errorText } from "@/shared/lib/errorText";

import { SqlText } from "./SqlText";

/** Unsaved edits of a table: how many, what they would run, and saving or dropping them. */
export function PendingBar({
  count,
  saving,
  dialect,
  preview,
  onApply,
  onDiscard,
}: {
  count: number;
  saving: boolean;
  dialect: SQLDialect;
  preview: () => Promise<string[]>;
  onApply: () => void;
  onDiscard: () => void;
}) {
  const [sql, setSql] = useState<string | null>(null);

  const show = () => {
    preview()
      .then((statements) => setSql(statements.join("\n")))
      .catch((error: unknown) => toast.error(errorText(error)));
  };

  return (
    <div
      role="region"
      aria-label="Unsaved edits"
      className="flex h-9 shrink-0 items-center gap-1.5 border-t border-border-subtle bg-bg-ground px-2 text-ui-xs"
    >
      <span className="mr-auto flex items-center gap-2 tabular-nums">
        <span aria-hidden="true" className="size-2 bg-status-warning" />
        {count} unsaved {count === 1 ? "edit" : "edits"}
      </span>
      <Button variant="ghost" size="sm" onClick={show}>
        Show SQL
      </Button>
      <Button variant="ghost" size="sm" disabled={saving} onClick={onDiscard}>
        Discard
      </Button>
      <Button
        size="sm"
        disabled={saving}
        onClick={onApply}
        title={`Save all edits (${menuShortcut(["mod"], "S")})`}
      >
        {saving && <Spinner size={12} className="animate-spin" />}
        Save
      </Button>
      <Dialog open={sql !== null} onOpenChange={(open) => !open && setSql(null)}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>SQL of the unsaved edits</DialogTitle>
            <DialogDescription>
              Save runs these in one transaction. If one fails, none of them is kept.
            </DialogDescription>
          </DialogHeader>
          <div className="h-72 overflow-hidden rounded-[5px] ring-1 ring-border-subtle ring-inset">
            <SqlText sql={sql ?? ""} dialect={dialect} />
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
