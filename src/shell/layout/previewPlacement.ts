import { create } from "zustand";
import { persist } from "zustand/middleware";

import { useLayoutStore } from "./store";
import { findPanelByKind } from "./tree/operations";

type PreviewPlacement = "floating" | "side";

/** Where the preview opens; it stays where it was put last. */
const usePreviewPlacement = create<{ placement: PreviewPlacement }>()(
  persist((): { placement: PreviewPlacement } => ({ placement: "floating" }), {
    name: "pragma.preview.placement.v1",
  }),
);

function dockedPreviewId(): string | null {
  return findPanelByKind(useLayoutStore.getState().root, "preview")?.id ?? null;
}

/** Shows the preview beside the given editor or floating, as it was used last. */
export function openPreviewPanel(editorPanelId: string | null): void {
  const layout = useLayoutStore.getState();
  const floating = layout.floating.some((window) => findPanelByKind(window.child, "preview"));
  if (floating || dockedPreviewId()) return;
  const editor = editorPanelId ?? findPanelByKind(layout.root, "editor")?.id;
  if (usePreviewPlacement.getState().placement === "side" && editor) {
    layout.splitPanel(editor, "horizontal", "preview");
  } else {
    layout.addFloatingPanel("preview");
  }
}

/** Moves the floating preview to the right of the editor. */
export function dockPreview(): void {
  const layout = useLayoutStore.getState();
  const window = layout.floating.find((item) => findPanelByKind(item.child, "preview"));
  const editor = findPanelByKind(layout.root, "editor");
  if (!window || !editor) return;
  usePreviewPlacement.setState({ placement: "side" });
  useLayoutStore.setState({ floating: layout.floating.filter((item) => item !== window) });
  layout.splitPanel(editor.id, "horizontal", "preview");
}

export function floatPreview(): void {
  usePreviewPlacement.setState({ placement: "floating" });
  useLayoutStore.getState().addFloatingPanel("preview");
}

export function closeDockedPreview(): void {
  const id = dockedPreviewId();
  if (id) useLayoutStore.getState().closePanel(id);
}
