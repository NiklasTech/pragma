import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

import { findInTexts } from "./findText";

const ALL = "markdown-find";
const CURRENT = "markdown-find-current";
const BLOCKS = "p, li, h1, h2, h3, h4, h5, h6, td, th, pre, summary, dt, dd";

function findRanges(root: HTMLElement, query: string): Range[] {
  const groups = new Map<Element, Text[]>();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    const parent = node.parentElement;
    // KaTeX keeps a hidden copy of each formula for screen readers.
    if (!parent || parent.closest(".katex-mathml, svg, style")) continue;
    const block = parent.closest(BLOCKS) ?? root;
    groups.set(block, [...(groups.get(block) ?? []), node]);
  }
  return [...groups.values()].flatMap((nodes) =>
    findInTexts(
      nodes.map((node) => node.data),
      query,
    ).map((match) => {
      const range = document.createRange();
      range.setStart(nodes[match.startNode], match.startOffset);
      range.setEnd(nodes[match.endNode], match.endOffset);
      return range;
    }),
  );
}

function clearHighlights(): void {
  CSS.highlights?.delete(ALL);
  CSS.highlights?.delete(CURRENT);
}

/** Find inside the rendered document; matches are painted without touching its markup. */
export function useFindInDocument(
  scrollerRef: RefObject<HTMLElement | null>,
  query: string,
  source: string,
) {
  const ranges = useRef<Range[]>([]);
  const [state, setState] = useState({ count: 0, index: 0 });

  const show = useCallback((index: number) => {
    const range = ranges.current[index];
    if (!range) return;
    CSS.highlights?.set(CURRENT, new Highlight(range));
    range.startContainer.parentElement?.scrollIntoView({ block: "center" });
    setState({ count: ranges.current.length, index });
  }, []);

  useEffect(() => {
    const root = scrollerRef.current?.querySelector<HTMLElement>("article");
    clearHighlights();
    ranges.current = root && query ? findRanges(root, query) : [];
    setState({ count: ranges.current.length, index: 0 });
    if (ranges.current.length > 0) {
      CSS.highlights?.set(ALL, new Highlight(...ranges.current));
      show(0);
    }
    return clearHighlights;
  }, [query, scrollerRef, show, source]);

  const step = useCallback(
    (by: 1 | -1) => {
      const { length } = ranges.current;
      if (length > 0) show((state.index + by + length) % length);
    },
    [show, state.index],
  );

  return { ...state, step };
}
