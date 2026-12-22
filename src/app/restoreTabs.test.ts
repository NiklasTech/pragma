import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

// The store reads both globals while it is imported.
const invokeMock = vi.hoisted(() => {
  const data = new Map<string, string>();
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("localStorage", {
    getItem: (name: string) => data.get(name) ?? null,
    setItem: (name: string, value: string) => data.set(name, value),
    removeItem: (name: string) => data.delete(name),
  });
  return vi.fn();
});

vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

import { useEditorStore, type EditorTab } from "@/shared/stores/editor";
import { restoreTabs } from "./restoreTabs";

const STORAGE_KEY = "pragma.editor.v1.main";

function savedFile(path: string): EditorTab {
  return {
    id: path,
    kind: "file",
    path,
    name: path.split("/").pop() ?? path,
    content: "",
    originalContent: "",
    isModified: false,
  };
}

async function startWith(tabs: EditorTab[], activeTabId: string | null): Promise<void> {
  const state = {
    tabs,
    tabStates: tabs.map((tab) => ({
      tabId: tab.id,
      cursor: { line: 7, column: 3 },
      scrollTop: 40,
    })),
    activeTabId,
    activeTabIds: { left: activeTabId, right: "/w/gone.ts" },
    lastFocusedPanelId: "left",
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ state, version: 0 }));
  await useEditorStore.persist.rehydrate();
}

function diskHas(files: Record<string, string>): void {
  invokeMock.mockImplementation(async (_cmd: string, { path }: { path: string }) => {
    if (files[path] === undefined) throw `File not found: ${path}`;
    return { path, name: "", content: files[path], encoding: "UTF-8" };
  });
}

function savedIds(): string[] {
  window.dispatchEvent(new Event("pagehide"));
  const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as {
    state: { tabs: EditorTab[] };
  };
  return saved.state.tabs.map((tab) => tab.id);
}

const openIds = () => useEditorStore.getState().tabs.map((tab) => tab.id);

beforeEach(() => {
  invokeMock.mockReset();
  useEditorStore.setState({
    unrestored: null,
    tabs: [],
    tabStates: [],
    activeTabId: null,
    activeTabIds: {},
  });
});

describe("restoreTabs", () => {
  it("never shows a saved file before its content is read", async () => {
    await startWith([savedFile("/w/a.ts")], "/w/a.ts");
    expect(openIds()).toEqual([]);

    diskHas({ "/w/a.ts": "const a = 1;" });
    await restoreTabs();
    expect(useEditorStore.getState().tabs).toMatchObject([
      { id: "/w/a.ts", content: "const a = 1;", originalContent: "const a = 1;" },
    ]);
  });

  it("keeps the order, the focused tab, the panels and the cursor", async () => {
    await startWith(["/w/a.ts", "/w/gone.ts", "/w/b.ts"].map(savedFile), "/w/a.ts");
    diskHas({ "/w/a.ts": "a", "/w/b.ts": "b" });
    await restoreTabs();

    const state = useEditorStore.getState();
    expect(openIds()).toEqual(["/w/a.ts", "/w/b.ts"]);
    expect(state.activeTabId).toBe("/w/a.ts");
    expect(state.activeTabIds).toEqual({ left: "/w/a.ts" });
    expect(state.tabStates[1]).toMatchObject({
      tabId: "/w/b.ts",
      cursor: { line: 7, column: 3 },
      scrollTop: 40,
    });
  });

  it("does not lose tabs when the window reloads before the files are read", async () => {
    await startWith(["/w/a.ts", "/w/b.ts"].map(savedFile), "/w/a.ts");
    useEditorStore.getState().setLastFocusedPanelId("right");
    expect(savedIds()).toEqual(["/w/a.ts", "/w/b.ts"]);

    diskHas({ "/w/a.ts": "a" });
    await restoreTabs();
    expect(savedIds()).toEqual(["/w/a.ts"]);
  });

  it("keeps a file opened during the restore in front", async () => {
    await startWith(["/w/a.ts", "/w/b.ts"].map(savedFile), "/w/a.ts");
    diskHas({ "/w/a.ts": "a", "/w/b.ts": "b" });
    const restoring = restoreTabs();
    useEditorStore.getState().openFile({
      id: "/w/b.ts",
      path: "/w/b.ts",
      name: "b.ts",
      content: "b, edited",
      originalContent: "b",
      isModified: true,
    });
    await restoring;

    expect(openIds()).toEqual(["/w/a.ts", "/w/b.ts"]);
    expect(useEditorStore.getState().activeTabId).toBe("/w/b.ts");
    expect(useEditorStore.getState().tabs[1]).toMatchObject({ content: "b, edited" });
  });

  it("drops diffs and keeps previews", async () => {
    await startWith(
      [
        {
          id: "diff:a",
          kind: "diff",
          path: "/w/a.ts",
          name: "a.ts (Diff)",
          original: "",
          modified: "",
          patchText: "",
          staged: false,
        },
        {
          id: "preview:/w/logo.png",
          kind: "preview",
          path: "/w/logo.png",
          name: "logo.png",
          previewKind: "image",
        },
      ],
      "diff:a",
    );
    await restoreTabs();
    expect(openIds()).toEqual(["preview:/w/logo.png"]);
    expect(useEditorStore.getState().activeTabId).toBe("preview:/w/logo.png");
  });
});
