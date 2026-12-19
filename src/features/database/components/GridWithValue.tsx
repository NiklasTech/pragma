import { useEffect, useState, type ComponentProps } from "react";

import { ResultGrid, type CellPosition } from "./ResultGrid";
import { ValuePanel } from "./ValuePanel";

type GridProps = Omit<ComponentProps<typeof ResultGrid>, "selected" | "onSelect">;

/**
 * The grid and, when asked for, the selected value beside it. Another `part` of the same table keeps
 * column widths and starts at the top with nothing selected.
 */
export function GridWithValue({
  showValue,
  onCloseValue,
  part = "",
  ...grid
}: GridProps & { showValue: boolean; onCloseValue: () => void; part?: string }) {
  const [selected, setSelected] = useState<CellPosition | null>(null);
  useEffect(() => setSelected(null), [part]);
  const cell = selected ? (grid.rows[selected.row]?.[selected.column] ?? null) : null;
  return (
    <div className="flex h-full min-h-0">
      <div className="min-w-0 flex-1">
        <ResultGrid {...grid} part={part} selected={selected} onSelect={setSelected} />
      </div>
      {showValue && (
        <ValuePanel
          column={selected ? (grid.columns[selected.column]?.name ?? null) : null}
          cell={cell}
          onClose={onCloseValue}
        />
      )}
    </div>
  );
}
