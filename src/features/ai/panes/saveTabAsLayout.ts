import { captureTab } from "@/features/ai/panes/captureTab";
import { useLayoutPresetsStore } from "@/features/ai/panes/layoutPresets";

/// Keeps a tab's panes and what runs in them as a layout for New Task and the layout menus.
export function saveTabAsLayout(tabId: string, name: string): void {
  const layout = captureTab(tabId);
  if (layout && name.trim()) useLayoutPresetsStore.getState().save(name, layout);
}
