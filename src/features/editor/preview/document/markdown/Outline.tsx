import { useEffect, useState, type RefObject } from "react";

import { Button } from "@/shared/components/ui/button";
import { cn } from "@/shared/lib/utils";

import { scrollToAnchor } from "./anchors";

interface OutlineEntry {
  id: string;
  level: number;
  text: string;
}

/** How far below the top edge a heading still counts as the section being read. */
const READING_OFFSET = 32;

function headingsOf(scroller: HTMLElement): HTMLElement[] {
  return [
    ...scroller.querySelectorAll<HTMLElement>("article :is(h1,h2,h3,h4,h5,h6)[id]:not(.sr-only)"),
  ];
}

/** The document's headings, with the section at the top of the preview marked. */
export function Outline({
  scrollerRef,
  source,
}: {
  scrollerRef: RefObject<HTMLElement | null>;
  source: string;
}) {
  const [entries, setEntries] = useState<OutlineEntry[]>([]);
  const [active, setActive] = useState<string | null>(null);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    setEntries(
      headingsOf(scroller).map((heading) => ({
        id: heading.id,
        level: Number(heading.tagName.slice(1)),
        text: heading.textContent?.trim() ?? "",
      })),
    );
    const follow = () => {
      const edge = scroller.getBoundingClientRect().top + READING_OFFSET;
      const headings = headingsOf(scroller);
      const passed = headings.filter((heading) => heading.getBoundingClientRect().top <= edge);
      setActive((passed[passed.length - 1] ?? headings[0])?.id ?? null);
    };
    follow();
    scroller.addEventListener("scroll", follow, { passive: true });
    return () => scroller.removeEventListener("scroll", follow);
  }, [scrollerRef, source]);

  const top = Math.min(...entries.map((entry) => entry.level));

  return (
    <nav
      aria-label="Outline"
      className="w-52 shrink-0 overflow-y-auto border-r border-border-subtle py-2"
    >
      {entries.length === 0 && (
        <p className="px-3 text-ui-xs text-fg-muted">This document has no headings.</p>
      )}
      {entries.map((entry) => (
        <Button
          key={entry.id}
          variant="ghost"
          size="xs"
          aria-current={entry.id === active ? "location" : undefined}
          title={entry.text}
          style={{ paddingLeft: 12 + (entry.level - top) * 12 }}
          className={cn(
            "w-full justify-start rounded-none pr-2 font-normal text-fg-muted",
            entry.id === active && "bg-bg-hover text-fg-default",
          )}
          onClick={() => scrollerRef.current && scrollToAnchor(scrollerRef.current, entry.id)}
        >
          <span className="truncate">{entry.text}</span>
        </Button>
      ))}
    </nav>
  );
}
