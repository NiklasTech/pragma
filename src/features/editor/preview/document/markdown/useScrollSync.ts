import { useEffect, useRef, type RefObject } from "react";
import type { EditorView } from "@codemirror/view";

import { editorViewFor, onEditorViewsChange } from "@/features/editor/editorViews";

import { lineForTop, topForLine, type LineMark } from "./sourceLines";

function lineMarks(scroller: HTMLElement): LineMark[] {
  const origin = scroller.getBoundingClientRect().top - scroller.scrollTop;
  return [...scroller.querySelectorAll<HTMLElement>("[data-line]")].map((block) => ({
    line: Number(block.dataset.line),
    top: block.getBoundingClientRect().top - origin,
  }));
}

function topLineOf(view: EditorView): number {
  const top = Math.max(0, view.scrollDOM.scrollTop - view.documentPadding.top);
  const block = view.lineBlockAtHeight(top);
  const line = view.state.doc.lineAt(block.from).number;
  return line + Math.min(1, Math.max(0, (top - block.top) / block.height));
}

function scrollEditorTo(view: EditorView, line: number): void {
  const number = Math.min(view.state.doc.lines, Math.max(1, Math.floor(line)));
  const block = view.lineBlockAt(view.state.doc.line(number).from);
  view.scrollDOM.scrollTop =
    line <= 1 ? 0 : block.top + (line - number) * block.height + view.documentPadding.top;
}

/**
 * Keeps the preview and the file's editor at the same place. Only the side the user is on leads,
 * so the scroll it causes on the other side does not come back.
 */
export function useScrollSync(scrollerRef: RefObject<HTMLElement | null>, path: string): void {
  const leader = useRef<"editor" | "preview">("editor");
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    let detachEditor: (() => void) | null = null;
    let attached: EditorView | null = null;

    const leadPreview = () => {
      leader.current = "preview";
    };
    const onPreviewScroll = () => {
      if (leader.current !== "preview" || !attached) return;
      const atEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1;
      scrollEditorTo(
        attached,
        atEnd ? attached.state.doc.lines : lineForTop(lineMarks(scroller), scroller.scrollTop),
      );
    };

    const attach = () => {
      const view = editorViewFor(path);
      if (view === attached) return;
      detachEditor?.();
      detachEditor = null;
      attached = view;
      if (!view) return;
      const dom = view.scrollDOM;
      const leadEditor = () => {
        leader.current = "editor";
      };
      const onEditorScroll = () => {
        if (leader.current !== "editor") return;
        const atEnd = dom.scrollTop + dom.clientHeight >= dom.scrollHeight - 1;
        scroller.scrollTop =
          atEnd && dom.scrollTop > 0
            ? scroller.scrollHeight
            : topForLine(lineMarks(scroller), topLineOf(view));
      };
      const events = ["pointerenter", "pointerdown", "wheel", "keydown"] as const;
      for (const name of events) dom.addEventListener(name, leadEditor, { passive: true });
      dom.addEventListener("scroll", onEditorScroll, { passive: true });
      if (dom.scrollTop > 0) onEditorScroll();
      detachEditor = () => {
        for (const name of events) dom.removeEventListener(name, leadEditor);
        dom.removeEventListener("scroll", onEditorScroll);
      };
    };

    const events = ["pointerenter", "pointerdown", "wheel", "keydown"] as const;
    for (const name of events) scroller.addEventListener(name, leadPreview, { passive: true });
    scroller.addEventListener("scroll", onPreviewScroll, { passive: true });
    attach();
    const stopListening = onEditorViewsChange(attach);
    return () => {
      stopListening();
      detachEditor?.();
      for (const name of events) scroller.removeEventListener(name, leadPreview);
      scroller.removeEventListener("scroll", onPreviewScroll);
    };
  }, [scrollerRef, path]);
}
