import { create, type StateCreator } from "zustand";
import { persist } from "zustand/middleware";
import { useClosedTabsStore } from "./closedTabs";
import { crossWindowSync } from "./sync/crossWindowSync";
import { createThrottledJSONStorage } from "./throttledStorage";
import { getWindowScope } from "@/shared/lib/windowScope";

export interface CursorPosition {
  line: number;
  column: number;
}

export interface FileTab {
  id: string;
  kind: "file";
  path: string;
  name: string;
  content: string;
  originalContent: string;
  isModified: boolean;
  language?: string;
  /** Encoding the file was read with, such as `UTF-8` or `windows-1252`. */
  encoding?: string;
  /** Set when the user picked the encoding; otherwise it is detected again on each read. */
  encodingForced?: boolean;
}

export interface DiffTab {
  id: string;
  kind: "diff";
  path: string;
  name: string;
  original: string;
  modified: string;
  patchText: string;
  staged: boolean;
  /** Set for a working tree diff of `path` in this repository, which supports hunk actions. */
  repoPath?: string;
  sourceTabId?: string;
  agentReviewId?: string;
  agentApplied?: boolean;
}

export interface ReferenceLocation {
  filePath: string;
  range: {
    start: { line: number; character: number };
    end: { line: number; character: number };
  };
}

export interface ReferencesTab {
  id: string;
  kind: "references";
  path: string;
  name: string;
  symbol: string;
  locations: ReferenceLocation[];
}

/** Read-only view of a file that is not text: an image preview or a binary placeholder. */
export interface PreviewTab {
  id: string;
  kind: "preview";
  path: string;
  name: string;
  previewKind: "image" | "binary";
}

/** The git history of the open repository, shown as a tab beside the files. */
interface HistoryTab {
  id: typeof HISTORY_TAB_ID;
  kind: "history";
  path: string;
  name: string;
}

export const HISTORY_TAB_ID = "git-history";

/** A table, a query console or the overview of a database in the Databases view. */
export interface DatabaseTab {
  id: string;
  kind: "database";
  path: string;
  name: string;
  connectionId: string;
  view: "overview" | "table" | "console";
  /** The table's name or the console's id. */
  target: string;
  /** The schema of a table; "main" when missing. */
  schema?: string;
}

export type EditorTab = FileTab | DiffTab | ReferencesTab | PreviewTab | HistoryTab | DatabaseTab;

interface TabState {
  tabId: string;
  cursor: CursorPosition;
  scrollTop: number;
  pendingScroll?: CursorPosition | null;
}

type SavedTabs = Pick<EditorState, "tabs" | "tabStates" | "activeTabId" | "activeTabIds">;

interface EditorState {
  /** Tabs of the last session, without file content, until they are read from disk again. */
  unrestored: SavedTabs | null;
  tabs: EditorTab[];
  tabStates: TabState[];
  activeTabId: string | null;
  activeTabIds: Record<string, string | null>;
  lastFocusedPanelId: string | null;
  cursorPositions: Record<string, CursorPosition>;
  vimModes: Record<string, string | null>;
  _hasHydrated: boolean;
}

interface EditorActions {
  openFile: (file: Omit<FileTab, "kind">, panelId?: string | null) => void;
  openDiff: (diff: Omit<DiffTab, "kind" | "name" | "id"> & { id?: string; name?: string }) => void;
  openReferences: (refs: { path: string; symbol: string; locations: ReferenceLocation[] }) => void;
  openHistory: (panelId?: string | null) => void;
  closeTab: (tabId: string) => void;
  setActiveTab: (tabId: string) => void;
  setPanelActiveTab: (panelId: string, tabId: string | null) => void;
  setLastFocusedPanelId: (panelId: string | null) => void;
  getPanelActiveTabId: (panelId: string | null) => string | null;
  updateFileContent: (tabId: string, content: string) => void;
  setCursorPosition: (tabId: string, cursor: CursorPosition) => void;
  setScrollTop: (tabId: string, scrollTop: number) => void;
  setVimMode: (tabId: string, mode: string | null) => void;
  goToPosition: (tabId: string, position: CursorPosition | null) => void;
  markModified: (tabId: string, isModified: boolean) => void;
  reorderTabs: (fromIndex: number, toIndex: number) => void;
  markHydrated: () => void;
}

const STORAGE_KEY = `pragma.editor.v1.${getWindowScope()}`;
const PERSIST_INTERVAL_MS = 500;

const initialState: EditorState = {
  unrestored: null,
  tabs: [],
  tabStates: [],
  activeTabId: null,
  activeTabIds: {},
  lastFocusedPanelId: null,
  cursorPositions: {},
  vimModes: {},
  _hasHydrated: false,
};

function createTabState(tabId: string): TabState {
  return {
    tabId,
    cursor: { line: 0, column: 0 },
    scrollTop: 0,
  };
}

function isFileTab(tab: EditorTab): tab is FileTab {
  return tab.kind === "file";
}

function stripFileContent(tabs: EditorTab[]): EditorTab[] {
  return tabs.map((tab) =>
    isFileTab(tab) ? { ...tab, content: "", originalContent: "", isModified: false } : tab,
  );
}

const editorStoreCreator: StateCreator<EditorState & EditorActions> = (set, get) => ({
  ...initialState,

  openFile: (file, panelId) => {
    const { tabs, tabStates, activeTabIds } = get();
    const existing = tabs.find((t) => t.id === file.id);
    if (existing) {
      set({
        activeTabId: file.id,
        activeTabIds: panelId ? { ...activeTabIds, [panelId]: file.id } : activeTabIds,
      });
      return;
    }
    const fileTab: FileTab = {
      ...file,
      kind: "file",
      originalContent: file.originalContent ?? file.content,
    };
    set({
      tabs: [...tabs, fileTab],
      tabStates: [...tabStates, createTabState(file.id)],
      activeTabId: file.id,
      activeTabIds: panelId ? { ...activeTabIds, [panelId]: file.id } : activeTabIds,
    });
  },

  openDiff: (diff) => {
    const { tabs, tabStates, activeTabId } = get();
    const diffId = diff.id ?? `diff:${diff.path}:${diff.staged ? "staged" : "unstaged"}`;

    if (tabs.some((t) => t.id === diffId)) {
      if (activeTabId !== diffId) {
        set({ activeTabId: diffId });
      }
      return;
    }

    const fileName = diff.path.split("/").pop() ?? diff.path;
    const diffTab: DiffTab = {
      ...diff,
      id: diffId,
      kind: "diff",
      name: diff.name ?? `${fileName} (Diff)`,
    };

    set({
      tabs: [...tabs, diffTab],
      tabStates: [...tabStates, createTabState(diffId)],
      activeTabId: diffId,
    });
  },

  openHistory: (panelId) => {
    const { tabs, tabStates, activeTabIds } = get();
    const panels = panelId ? { ...activeTabIds, [panelId]: HISTORY_TAB_ID } : activeTabIds;
    if (tabs.some((t) => t.id === HISTORY_TAB_ID)) {
      set({ activeTabId: HISTORY_TAB_ID, activeTabIds: panels });
      return;
    }
    const historyTab: HistoryTab = {
      id: HISTORY_TAB_ID,
      kind: "history",
      path: "",
      name: "History",
    };
    set({
      tabs: [...tabs, historyTab],
      tabStates: [...tabStates, createTabState(HISTORY_TAB_ID)],
      activeTabId: HISTORY_TAB_ID,
      activeTabIds: panels,
    });
  },

  openReferences: (refs) => {
    const { tabs, tabStates } = get();
    const id = `references:${refs.symbol}`;
    const existing = tabs.find((t) => t.id === id);

    if (existing) {
      set({
        tabs: tabs.map((t) =>
          t.id === id && t.kind === "references"
            ? { ...t, path: refs.path, locations: refs.locations }
            : t,
        ),
        activeTabId: id,
      });
      return;
    }

    const referencesTab: ReferencesTab = {
      id,
      kind: "references",
      path: refs.path,
      name: `References: ${refs.symbol}`,
      symbol: refs.symbol,
      locations: refs.locations,
    };

    set({
      tabs: [...tabs, referencesTab],
      tabStates: [...tabStates, createTabState(id)],
      activeTabId: id,
    });
  },

  closeTab: (tabId) => {
    const { tabs, tabStates, activeTabId, activeTabIds } = get();
    const closing = tabs.find((t) => t.id === tabId);
    if (closing?.kind === "file") {
      const cursor = tabStates.find((s) => s.tabId === tabId)?.cursor ?? null;
      useClosedTabsStore.getState().push({ path: closing.path, cursor });
    } else if (closing?.kind === "preview") {
      useClosedTabsStore.getState().push({ path: closing.path, cursor: null });
    }
    const nextTabs = tabs.filter((t) => t.id !== tabId);
    const nextStates = tabStates.filter((s) => s.tabId !== tabId);
    let nextActive =
      activeTabId === tabId
        ? nextTabs.length > 0
          ? nextTabs[nextTabs.length - 1].id
          : null
        : activeTabId;
    const nextActiveTabIds: Record<string, string | null> = {};
    for (const [panelId, id] of Object.entries(activeTabIds)) {
      nextActiveTabIds[panelId] =
        id === tabId ? (nextTabs.length > 0 ? nextTabs[nextTabs.length - 1].id : null) : id;
    }
    set({
      tabs: nextTabs,
      tabStates: nextStates,
      activeTabId: nextActive,
      activeTabIds: nextActiveTabIds,
    });
  },

  setActiveTab: (tabId) => {
    set({ activeTabId: tabId });
  },

  setPanelActiveTab: (panelId, tabId) => {
    const { activeTabIds } = get();
    set({ activeTabIds: { ...activeTabIds, [panelId]: tabId } });
  },

  setLastFocusedPanelId: (panelId) => {
    set({ lastFocusedPanelId: panelId });
  },

  getPanelActiveTabId: (panelId) => {
    const { tabs, activeTabId, activeTabIds } = get();
    if (!panelId) return activeTabId;
    const panelActive = activeTabIds[panelId];
    if (panelActive && tabs.some((t) => t.id === panelActive)) return panelActive;
    if (activeTabId && tabs.some((t) => t.id === activeTabId)) return activeTabId;
    return tabs[0]?.id ?? null;
  },

  updateFileContent: (tabId, content) => {
    const { tabs } = get();
    set({
      tabs: tabs.map((t) =>
        t.id === tabId && t.kind === "file"
          ? { ...t, content, isModified: content !== t.originalContent }
          : t,
      ),
    });
  },

  setCursorPosition: (tabId, cursor) => {
    const { cursorPositions, tabStates } = get();
    const previous = cursorPositions[tabId];
    const tabState = tabStates.find((s) => s.tabId === tabId);
    const same = (p: CursorPosition | undefined) =>
      p?.line === cursor.line && p.column === cursor.column;
    if (same(previous) && (!tabState || same(tabState.cursor))) return;
    set({
      cursorPositions: { ...cursorPositions, [tabId]: cursor },
      tabStates: tabState
        ? tabStates.map((s) => (s.tabId === tabId ? { ...s, cursor } : s))
        : tabStates,
    });
  },

  setScrollTop: (tabId, scrollTop) => {
    const { tabStates } = get();
    if (!tabStates.some((s) => s.tabId === tabId && s.scrollTop !== scrollTop)) return;
    set({
      tabStates: tabStates.map((s) => (s.tabId === tabId ? { ...s, scrollTop } : s)),
    });
  },

  setVimMode: (tabId, mode) => {
    const { vimModes } = get();
    set({ vimModes: { ...vimModes, [tabId]: mode } });
  },

  goToPosition: (tabId, position) => {
    const { tabStates } = get();
    set({
      tabStates: tabStates.map((s) => (s.tabId === tabId ? { ...s, pendingScroll: position } : s)),
    });
  },

  markModified: (tabId, isModified) => {
    const { tabs } = get();
    set({
      tabs: tabs.map((t) =>
        t.id === tabId && t.kind === "file"
          ? { ...t, isModified, originalContent: isModified ? t.originalContent : t.content }
          : t,
      ),
    });
  },

  reorderTabs: (fromIndex, toIndex) => {
    const { tabs, tabStates } = get();
    if (
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= tabs.length ||
      toIndex >= tabs.length ||
      fromIndex === toIndex
    ) {
      return;
    }
    const nextTabs = [...tabs];
    const [movedTab] = nextTabs.splice(fromIndex, 1);
    nextTabs.splice(toIndex, 0, movedTab);

    const nextStates = [...tabStates];
    const fromStateIndex = tabStates.findIndex((s) => s.tabId === tabs[fromIndex].id);
    const toStateIndex = tabStates.findIndex((s) => s.tabId === tabs[toIndex].id);
    if (fromStateIndex !== -1 && toStateIndex !== -1) {
      const [movedState] = nextStates.splice(fromStateIndex, 1);
      nextStates.splice(toStateIndex, 0, movedState);
    }

    set({ tabs: nextTabs, tabStates: nextStates });
  },

  markHydrated: () => set({ _hasHydrated: true }),
});

export const useEditorStore = create<EditorState & EditorActions>()(
  persist(
    crossWindowSync<EditorState & EditorActions>("editor", getWindowScope())(editorStoreCreator),
    {
      name: STORAGE_KEY,
      storage: createThrottledJSONStorage(PERSIST_INTERVAL_MS),
      partialize: (state) => {
        // A reload before the restore is done must not save the still missing tabs as closed.
        const { tabs, tabStates, activeTabId, activeTabIds } = state.unrestored ?? state;
        return {
          tabs: stripFileContent(tabs),
          tabStates,
          activeTabId,
          activeTabIds,
          lastFocusedPanelId: state.lastFocusedPanelId,
        };
      },
      onRehydrateStorage: () => (state) => {
        if (!state) return;
        state.markHydrated();
      },
      // Saved file tabs have no content, so they stay out of `tabs`: saving one would empty its file.
      merge: (persistedState, currentState) => {
        const saved = persistedState as Partial<EditorState> | undefined;
        return {
          ...currentState,
          lastFocusedPanelId: saved?.lastFocusedPanelId ?? null,
          unrestored: saved?.tabs?.length
            ? {
                tabs: saved.tabs,
                tabStates: saved.tabStates ?? [],
                activeTabId: saved.activeTabId ?? null,
                activeTabIds: saved.activeTabIds ?? {},
              }
            : null,
          _hasHydrated: false,
        };
      },
    },
  ),
);
