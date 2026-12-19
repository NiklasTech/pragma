import { useEffect, useState } from "react";
import { Copy, PencilSimple, X } from "@phosphor-icons/react";
import { toast } from "sonner";

import { Button } from "@/shared/components/ui/button";
import { IconButton } from "@/shared/components/ui/icon-button";
import { Textarea } from "@/shared/components/ui/textarea";
import { formatBytes } from "@/features/editor/preview/zoom";
import { copyToClipboard } from "@/shared/lib/clipboard";
import { errorText } from "@/shared/lib/errorText";

import { cellText, isPartial, prettyJson } from "../cells";
import type { Cell } from "../types";

function note(cell: Cell): string | null {
  if (!isPartial(cell)) return null;
  return cell.kind === "blob"
    ? `Binary data, ${formatBytes(cell.size)}. The first bytes:`
    : `${formatBytes(cell.size)} of text, shown up to the first 64 KB.`;
}

interface ValuePanelProps {
  column: string | null;
  cell: Cell;
  onClose: () => void;
  /** Present when the value can be changed. */
  onSave?: (value: string) => void;
  /** Reads a value in full that the cell holds only the start of. */
  onLoad?: () => Promise<string | null>;
  /** Starts with the value in a text field. */
  startEditing?: boolean;
}

/** The selected value in full, JSON indented, and a text field for longer edits. */
export function ValuePanel({
  column,
  cell,
  onClose,
  onSave,
  onLoad,
  startEditing = false,
}: ValuePanelProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const text = prettyJson(cell) ?? cellText(cell);
  const hint = note(cell);
  const isBlob = isPartial(cell) && cell.kind === "blob";
  const canEdit = onSave !== undefined && column !== null && !isBlob;

  const edit = async () => {
    try {
      // A cut value has to be whole before it is edited, or saving would cut it for good.
      setDraft(isPartial(cell) && onLoad ? ((await onLoad()) ?? "") : cellText(cell));
    } catch (error) {
      toast.error(errorText(error));
    }
  };

  useEffect(() => {
    if (startEditing && canEdit) void edit();
    // Only when the panel opens for a cell; it is mounted anew for every other one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <aside
      aria-label="Value"
      className="flex w-80 max-w-[45%] shrink-0 flex-col border-l border-border-subtle bg-bg-ground"
    >
      <div className="flex h-[30px] shrink-0 items-center gap-1 border-b border-border-subtle pr-1 pl-3">
        <span className="min-w-0 flex-1 truncate font-mono text-ui-xs">{column ?? "Value"}</span>
        {canEdit && draft === null && (
          <IconButton
            icon={PencilSimple}
            label="Edit value"
            size="sm"
            onClick={() => void edit()}
          />
        )}
        <IconButton
          icon={Copy}
          label="Copy value"
          size="sm"
          disabled={cell === null}
          onClick={() => void copyToClipboard(text)}
        />
        <IconButton icon={X} label="Close value panel" size="sm" onClick={onClose} />
      </div>
      {draft !== null ? (
        <div className="flex min-h-0 flex-1 flex-col gap-2 p-2">
          <Textarea
            autoFocus
            aria-label={`New value of ${column}`}
            value={draft}
            spellCheck={false}
            onChange={(event) => setDraft(event.target.value)}
            className="min-h-0 flex-1 resize-none font-mono text-ui-xs"
          />
          <div className="flex justify-end gap-1.5">
            <Button variant="ghost" size="sm" onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                onSave?.(draft);
                setDraft(null);
              }}
            >
              Set value
            </Button>
          </div>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto p-3 font-mono text-ui-xs">
          {hint && <p className="mb-2 text-fg-muted">{hint}</p>}
          {column === null ? (
            <p className="text-fg-muted">Select a cell to see its value.</p>
          ) : cell === null ? (
            <p className="text-fg-subtle italic">NULL</p>
          ) : (
            <pre className="break-words whitespace-pre-wrap select-text">{text}</pre>
          )}
        </div>
      )}
    </aside>
  );
}
