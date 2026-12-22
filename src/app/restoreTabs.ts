import { invoke } from "@tauri-apps/api/core";
import { useEditorStore, type EditorTab } from "@/shared/stores/editor";

interface FileReadResult {
  content: string;
  encoding: string;
}

async function reopen(tab: EditorTab): Promise<EditorTab | null> {
  // Diffs and references describe a moment that has passed; everything else loads itself.
  if (tab.kind === "diff" || tab.kind === "references") return null;
  if (tab.kind !== "file") return tab;
  try {
    const { content, encoding } = await invoke<FileReadResult>("read_text_file", {
      path: tab.path,
      encoding: tab.encodingForced ? tab.encoding : null,
    });
    return { ...tab, content, originalContent: content, isModified: false, encoding };
  } catch {
    // The file no longer exists or cannot be read.
    return null;
  }
}

/// Opens the tabs of the last session with their content from disk, all at once.
export async function restoreTabs(): Promise<void> {
  const saved = useEditorStore.getState().unrestored;
  if (!saved) return;
  const reopened = (await Promise.all(saved.tabs.map(reopen))).filter((tab) => tab !== null);

  useEditorStore.setState((state) => {
    // Tabs opened while the files were read stay, and keep the focus.
    const openIds = new Set(state.tabs.map((tab) => tab.id));
    const restored = reopened.filter((tab) => !openIds.has(tab.id));
    const available = new Set([...openIds, ...restored.map((tab) => tab.id)]);
    const savedActive =
      saved.activeTabId && available.has(saved.activeTabId)
        ? saved.activeTabId
        : (restored[restored.length - 1]?.id ?? null);
    return {
      tabs: [...restored, ...state.tabs],
      tabStates: [
        ...restored.map((tab) => ({
          cursor: { line: 0, column: 0 },
          scrollTop: 0,
          ...saved.tabStates.find((item) => item.tabId === tab.id),
          tabId: tab.id,
          pendingScroll: null,
        })),
        ...state.tabStates,
      ],
      activeTabId: state.activeTabId ?? savedActive,
      activeTabIds: {
        ...Object.fromEntries(
          Object.entries(saved.activeTabIds).filter(([, id]) => id !== null && available.has(id)),
        ),
        ...state.activeTabIds,
      },
      unrestored: null,
    };
  });
}
