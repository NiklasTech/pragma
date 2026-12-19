import type { EditorView } from "@codemirror/view";

const views = new Map<string, EditorView>();
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

/** Makes the mounted editor of a file known to features beside it, such as the preview. */
export function registerEditorView(path: string, view: EditorView): () => void {
  views.set(path, view);
  notify();
  return () => {
    if (views.get(path) !== view) return;
    views.delete(path);
    notify();
  };
}

export function editorViewFor(path: string): EditorView | null {
  return views.get(path) ?? null;
}

export function onEditorViewsChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
