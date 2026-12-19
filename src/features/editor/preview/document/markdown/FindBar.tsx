import { useState, type KeyboardEvent, type RefObject } from "react";
import { CaretDown, CaretUp, X } from "@phosphor-icons/react";

import { IconButton } from "@/shared/components/ui/icon-button";
import { Input } from "@/shared/components/ui/input";

import { useFindInDocument } from "./useFindInDocument";

export function FindBar({
  scrollerRef,
  source,
  onClose,
}: {
  scrollerRef: RefObject<HTMLElement | null>;
  source: string;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const { count, index, step } = useFindInDocument(scrollerRef, query, source);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter") {
      event.preventDefault();
      step(event.shiftKey ? -1 : 1);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
  };

  return (
    <div
      role="search"
      className="flex shrink-0 items-center gap-1 border-b border-border px-3 py-1"
      onKeyDown={onKeyDown}
    >
      <Input
        autoFocus
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Find in document"
        aria-label="Find in document"
        className="h-7 max-w-64"
      />
      <span className="min-w-14 px-1 text-ui-xs text-fg-muted tabular-nums" aria-live="polite">
        {query && (count > 0 ? `${index + 1} of ${count}` : "No results")}
      </span>
      <IconButton
        icon={CaretUp}
        size="sm"
        label="Previous match"
        disabled={count === 0}
        onClick={() => step(-1)}
      />
      <IconButton
        icon={CaretDown}
        size="sm"
        label="Next match"
        disabled={count === 0}
        onClick={() => step(1)}
      />
      <IconButton icon={X} size="sm" label="Close find" className="ml-auto" onClick={onClose} />
    </div>
  );
}
