import { useEffect, useRef, useState } from "react";

import { Input } from "@/shared/components/ui/input";

/** Where to go after a value was typed. */
export type EditorExit = "stay" | "down" | "right";

/** The field that replaces a cell while its value is typed. */
export function CellEditor({
  label,
  initial,
  onCommit,
  onCancel,
}: {
  label: string;
  initial: string;
  onCommit: (value: string, exit: EditorExit) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  const inputRef = useRef<HTMLInputElement>(null);
  // Leaving the field after Enter or Escape must not save a second time.
  const done = useRef(false);

  useEffect(() => inputRef.current?.focus(), []);

  const commit = (exit: EditorExit) => {
    if (done.current) return;
    done.current = true;
    onCommit(value, exit);
  };

  return (
    <Input
      ref={inputRef}
      aria-label={label}
      value={value}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => commit("stay")}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") commit("down");
        else if (event.key === "Tab") {
          event.preventDefault();
          commit("right");
        } else if (event.key === "Escape") {
          done.current = true;
          onCancel();
        }
      }}
      className="absolute inset-0 z-10 h-full rounded-none bg-bg-root px-2 font-mono text-ui-xs ring-1 ring-primary ring-inset"
    />
  );
}
