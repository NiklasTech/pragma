import { Copy, X } from "@phosphor-icons/react";

import { IconButton } from "@/shared/components/ui/icon-button";
import { formatBytes } from "@/features/editor/preview/zoom";
import { copyToClipboard } from "@/shared/lib/clipboard";

import { cellText, isPartial, prettyJson } from "../cells";
import type { Cell } from "../types";

function note(cell: Cell): string | null {
  if (!isPartial(cell)) return null;
  return cell.kind === "blob"
    ? `Binary data, ${formatBytes(cell.size)}. The first bytes:`
    : `${formatBytes(cell.size)} of text, shown up to the first 64 KB.`;
}

/** The selected value in full, JSON indented. */
export function ValuePanel({
  column,
  cell,
  onClose,
}: {
  column: string | null;
  cell: Cell;
  onClose: () => void;
}) {
  const text = prettyJson(cell) ?? cellText(cell);
  const hint = note(cell);
  return (
    <aside
      aria-label="Value"
      className="flex w-80 max-w-[45%] shrink-0 flex-col border-l border-border-subtle bg-bg-ground"
    >
      <div className="flex h-[30px] shrink-0 items-center gap-1 border-b border-border-subtle pr-1 pl-3">
        <span className="min-w-0 flex-1 truncate font-mono text-ui-xs">{column ?? "Value"}</span>
        <IconButton
          icon={Copy}
          label="Copy value"
          size="sm"
          disabled={cell === null}
          onClick={() => void copyToClipboard(text)}
        />
        <IconButton icon={X} label="Close value panel" size="sm" onClick={onClose} />
      </div>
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
    </aside>
  );
}
