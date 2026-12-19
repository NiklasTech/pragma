import { useEffect, useRef, useState, type ComponentProps } from "react";

import { ResultGrid, type CellPosition } from "./ResultGrid";
import { ValuePanel } from "./ValuePanel";

type GridProps = Omit<ComponentProps<typeof ResultGrid>, "selected" | "onSelect" | "onEditLong">;

/**
 * The grid and, when asked for, the selected value beside it. Another `part` of the same table keeps
 * column widths and starts at the top with nothing selected.
 */
export function GridWithValue({
  showValue,
  onShowValue,
  onLoadValue,
  part = "",
  ...grid
}: GridProps & {
  showValue: boolean;
  onShowValue: (show: boolean) => void;
  /** Reads a value in full that the grid has only the start of. */
  onLoadValue?: (position: CellPosition) => Promise<string | null>;
}) {
  const [selected, setSelected] = useState<CellPosition | null>(null);
  /** The cell that was opened to be edited in the panel. */
  const [longEdit, setLongEdit] = useState<CellPosition | null>(null);
  useEffect(() => {
    setSelected(null);
    setLongEdit(null);
  }, [part]);

  // Rows move when one is added above them or goes away, and the selection must not slip to another.
  const { newRows = 0 } = grid;
  const newRowsBefore = useRef(newRows);
  useEffect(() => {
    const added = newRows > newRowsBefore.current;
    if (newRows === newRowsBefore.current) return;
    newRowsBefore.current = newRows;
    setLongEdit(null);
    setSelected((current) => (added ? { row: 0, column: current?.column ?? 0 } : null));
  }, [newRows]);

  const cell = selected ? (grid.rows[selected.row]?.[selected.column] ?? null) : null;
  const canEdit = selected !== null && grid.editing?.isEditable(selected.row, selected.column);
  const isLongEdit =
    longEdit !== null && longEdit.row === selected?.row && longEdit.column === selected.column;

  return (
    <div className="flex h-full min-h-0">
      <div className="min-w-0 flex-1">
        <ResultGrid
          {...grid}
          part={part}
          selected={selected}
          onSelect={(position) => {
            setSelected(position);
            setLongEdit(null);
          }}
          onEditLong={(position) => {
            setSelected(position);
            setLongEdit(position);
            onShowValue(true);
          }}
        />
      </div>
      {showValue && (
        <ValuePanel
          key={`${part}:${selected?.row}:${selected?.column}:${isLongEdit}`}
          column={selected ? (grid.columns[selected.column]?.name ?? null) : null}
          cell={cell}
          startEditing={isLongEdit}
          onClose={() => onShowValue(false)}
          onSave={
            canEdit ? (value) => grid.editing?.set(selected.row, selected.column, value) : undefined
          }
          onLoad={selected && onLoadValue ? () => onLoadValue(selected) : undefined}
        />
      )}
    </div>
  );
}
