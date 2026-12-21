import { openPreviewPanel } from "@/shared/layout/previewPlacement";
import { useUiModeStore } from "@/shared/mode/store";

import { useProjectServers, type ServerTarget } from "./store";

/** Shows what could start the project's servers in the code view's preview. */
export function offerProjectServers(target: ServerTarget): void {
  useProjectServers.getState().show(target);
  useUiModeStore.getState().setUiMode("editor");
  openPreviewPanel(null);
}
