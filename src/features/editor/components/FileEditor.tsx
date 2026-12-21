import { useEffect, useRef, useState, useCallback, useMemo } from "react";
import { EditorView } from "@codemirror/view";
import { Compartment } from "@codemirror/state";
import { externalUpdate } from "@/features/editor/compartments";
import { minimalChange } from "@/shared/lib/editor/minimalChange";
import { useLspDiagnostics } from "@/features/editor/lsp/useLspDiagnostics";
import { useLspDocumentSync } from "@/features/editor/lsp/useLspDocumentSync";
import { useLspStatus } from "@/features/editor/lsp/useLspStatus";
import { useProblemsStore } from "@/shared/stores/problems";
import { createLinter } from "./extensions/diagnostics";
import { useAIStore } from "@/shared/stores/ai";
import { useAIEditStore } from "@/shared/stores/aiEdit";
import { completionReady } from "@/shared/lib/completionReady";
import { hintMissingCompletionModel } from "../completionSetupHint";
import { useEditorStore } from "@/shared/stores/editor";
import { useLayoutStore } from "@/shared/layout";
import { useSettingsStore } from "@/shared/stores/settings";
import { useAutoSave } from "@/features/editor/hooks/useAutoSave";
import { useTheme } from "@/theme";
import { detectLanguage } from "@/shared/lib/language";
import { matchShortcut } from "@/shared/lib/shortcuts";
import { useOutlineCommand } from "@/features/editor/lsp/outline";
import { useDebugStore } from "@/features/debug/store";
import { StickyLinesOverlay } from "./StickyLinesOverlay";
import { useGitStore } from "@/shared/stores/git";
import { useEditorExtensions } from "@/features/editor/hooks/useEditorExtensions";
import { useEditorMount } from "@/features/editor/hooks/useEditorMount";
import { useEditorReconfiguration } from "@/features/editor/hooks/useEditorReconfiguration";
import { useDebugEditorDecorations } from "@/features/debug/debugEditor";
import { useLspEditorWiring } from "@/features/editor/hooks/useLspEditorWiring";
import { useEditorSearchEvents } from "@/features/editor/hooks/useEditorSearchEvents";
import { useEditorLanguageSync } from "@/features/editor/hooks/useEditorLanguageSync";
import { useBlameGutter } from "@/features/editor/hooks/useBlameGutter";
import { useGitChangeGutter } from "@/features/editor/hooks/useGitChangeGutter";
import { useEditorDisplaySettings } from "@/features/editor/hooks/useEditorDisplaySettings";
import { useEditorSetting, useLspEnabled } from "@/shared/stores/workspaceSettings/effective";

export function FileEditor({
  content,
  fileName,
  filePath,
  tabId,
  isModified,
  onChange,
  vimEnabled,
}: {
  content: string;
  fileName: string;
  filePath: string;
  tabId: string;
  isModified: boolean;
  onChange: (value: string) => void;
  vimEnabled: boolean;
}) {
  const language = detectLanguage(fileName);
  useOutlineCommand();
  useLspDiagnostics();
  useLspStatus();
  useLspDocumentSync(language, filePath, content, isModified);

  const problems = useProblemsStore((state) => state.problems);
  const diagnostics = useMemo(
    () => problems.filter((p) => p.filePath === filePath),
    [problems, filePath],
  );

  const fileBreakpoints = useDebugStore((state) => state.breakpoints[filePath]);
  const fileBreakpointSettings = useDebugStore((state) => state.breakpointSettings[filePath]);

  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const filePathRef = useRef(filePath);
  filePathRef.current = filePath;
  const syncedContentRef = useRef(content);
  const breakpointCompartmentRef = useRef(new Compartment());
  const diagnosticsCompartmentRef = useRef(new Compartment());
  const lspCompletionCompartmentRef = useRef(new Compartment());
  const lspDefinitionCompartmentRef = useRef(new Compartment());
  const lspHoverCompartmentRef = useRef(new Compartment());
  const lspReferencesCompartmentRef = useRef(new Compartment());
  const lspRenameCompartmentRef = useRef(new Compartment());
  const lspSignatureHelpCompartmentRef = useRef(new Compartment());
  const lspDocumentSymbolsCompartmentRef = useRef(new Compartment());
  const lspInlayHintsCompartmentRef = useRef(new Compartment());
  const [editorView, setEditorView] = useState<EditorView | null>(null);
  const getEditorView = useCallback(() => editorView, [editorView]);
  const { themeId, resolvedMode } = useTheme();
  const [hasSelection, setHasSelection] = useState(false);
  const { handleBlur } = useAutoSave();
  const tabSize = useEditorSetting("tabSize");
  const insertSpaces = useEditorSetting("insertSpaces");
  const {
    fontSize,
    fontFamily,
    fontId,
    wordWrap,
    lineNumbers: showLineNumbers,
    stickyLines,
    inlayHints: inlayHintsEnabled,
  } = useSettingsStore((state) => state.editor);
  const experimentalLsp = useSettingsStore((state) => state.experimental.lsp);
  const lspEnabledForLanguage = useLspEnabled(language);
  const blameEnabled = useGitStore((state) => state.blameEnabled);
  const blamePath = useGitStore((state) => state.blamePath);
  const blameLines = useGitStore((state) => state.blameLines);
  const editorFontFamily = fontId || fontFamily;
  const tabStates = useEditorStore((s) => s.tabStates);
  const goToPosition = useEditorStore((s) => s.goToPosition);
  const setVimMode = useEditorStore((s) => s.setVimMode);
  const setCursorPosition = useEditorStore((s) => s.setCursorPosition);
  const pendingScroll = tabStates.find((s) => s.tabId === tabId)?.pendingScroll ?? null;
  const activeProvider = useAIStore((state) => state.activeProvider);
  const activeModel = useAIStore((state) => state.activeModel);
  const providers = useAIStore((state) => state.providers);
  const inlineCompletion = useAIStore((state) => state.inlineCompletion);
  const completionDebounce = useAIStore((state) => state.completionDebounce);
  const completionTriggerCharacters = useAIStore((state) => state.completionTriggerCharacters);
  const nextEdit = useSettingsStore((state) => state.ai.nextEditPrediction);
  const apiKeyRefs = useAIStore((state) => state.apiKeyRefs);
  const copilotSignedIn = useAIStore((state) => state.copilotAuth.authenticated);
  const loadKeyStatus = useAIStore((state) => state.loadKeyStatus);
  const loadCopilotAuthStatus = useAIStore((state) => state.loadCopilotAuthStatus);
  const providerConfig = providers[activeProvider];
  const canComplete =
    inlineCompletion &&
    completionReady(activeProvider, providerConfig, apiKeyRefs[activeProvider], copilotSignedIn);

  const createExtensions = useEditorExtensions({
    diagnosticsCompartmentRef,
    breakpointCompartmentRef,
    lspCompletionCompartmentRef,
    lspDefinitionCompartmentRef,
    lspHoverCompartmentRef,
    lspReferencesCompartmentRef,
    lspRenameCompartmentRef,
    lspSignatureHelpCompartmentRef,
    lspDocumentSymbolsCompartmentRef,
    lspInlayHintsCompartmentRef,
    filePathRef,
    setHasSelection,
    showLineNumbers,
    tabSize,
    insertSpaces,
    fontSize,
    editorFontFamily,
    wordWrap,
  });

  useEffect(() => {
    if (activeProvider === "copilot") void loadCopilotAuthStatus();
    else if (activeProvider !== "ollama") void loadKeyStatus(activeProvider);
  }, [activeProvider, loadKeyStatus, loadCopilotAuthStatus]);

  useEditorMount({
    containerRef,
    viewRef,
    content,
    onChange: (value) => {
      syncedContentRef.current = value;
      onChange(value);
      if (inlineCompletion && !canComplete) void hintMissingCompletionModel();
    },
    vimEnabled,
    filePath,
    createExtensions,
    canComplete,
    completionDebounce,
    completionTriggerCharacters,
    nextEdit,
    activeProvider,
    activeModel,
    providerConfig,
    setEditorView,
    setVimMode: (mode) => setVimMode(tabId, mode),
    setCursorPos: (pos) => setCursorPosition(tabId, pos),
    restore: tabStates.find((s) => s.tabId === tabId) ?? null,
    saveScrollTop: (scrollTop) => useEditorStore.getState().setScrollTop(tabId, scrollTop),
  });

  const readSelectedText = useCallback(() => {
    const state = viewRef.current?.state;
    if (!state) return "";
    const { from, to } = state.selection.main;
    return state.doc.sliceString(from, to);
  }, []);

  const handleEditWithAI = useCallback(() => {
    if (!hasSelection) return;
    const selectedText = readSelectedText();
    if (selectedText.length === 0) return;

    const language = detectLanguage(fileName);
    useAIEditStore.getState().startEdit({
      originalCode: selectedText,
      filePath,
      fileTabId: tabId,
      language,
    });
    useLayoutStore.getState().setAIMode("drawer-right");
  }, [hasSelection, readSelectedText, fileName, filePath, tabId]);

  const captureActiveSelection = useCallback(() => {
    if (!hasSelection) return null;
    const selectedText = readSelectedText();
    return selectedText.length === 0 ? null : selectedText;
  }, [hasSelection, readSelectedText]);

  useEffect(() => {
    if (!viewRef.current || !pendingScroll) return;

    const view = viewRef.current;
    const doc = view.state.doc;
    const targetLine = Math.max(1, Math.min(pendingScroll.line, doc.lines));
    const line = doc.line(targetLine);
    const targetColumn = Math.max(1, Math.min(pendingScroll.column, line.length + 1));
    const pos = line.from + targetColumn - 1;

    view.dispatch({
      selection: { anchor: pos },
      effects: EditorView.scrollIntoView(pos, { y: "center" }),
    });
    goToPosition(tabId, null);
  }, [pendingScroll, tabId, goToPosition]);

  useEditorReconfiguration({
    viewRef,
    themeId,
    resolvedMode,
    fontSize,
    editorFontFamily,
    showLineNumbers,
    fileBreakpoints,
    fileBreakpointSettings,
    filePath,
    wordWrap,
    tabSize,
    insertSpaces,
  });

  const shortcuts = useSettingsStore((state) => state.shortcuts);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!viewRef.current?.hasFocus) return;

      if (e.ctrlKey || e.metaKey) {
        if (e.key === "+" || e.key === "=") {
          e.preventDefault();
          useSettingsStore.getState().setEditorSettings({ fontSize: fontSize + 1 });
          return;
        }
        if (e.key === "-") {
          e.preventDefault();
          useSettingsStore.getState().setEditorSettings({ fontSize: Math.max(8, fontSize - 1) });
          return;
        }
      }

      if (matchShortcut(e, shortcuts["edit.editWithAI"])) {
        e.preventDefault();
        const text = captureActiveSelection();
        if (text) handleEditWithAI();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [captureActiveSelection, handleEditWithAI, fontSize, shortcuts]);

  useEffect(() => {
    // Content the editor just reported back needs no comparison against the document.
    if (!viewRef.current || content === syncedContentRef.current) return;
    syncedContentRef.current = content;

    const current = viewRef.current.state.doc.toString();
    if (current !== content) {
      viewRef.current.dispatch({
        changes: minimalChange(current, content),
        effects: externalUpdate.of(),
      });
    }
  }, [content]);

  useEffect(() => {
    if (!viewRef.current) return;

    viewRef.current.dispatch({
      effects: diagnosticsCompartmentRef.current.reconfigure(createLinter(diagnostics)),
    });
  }, [diagnostics]);

  useLspEditorWiring({
    viewRef,
    language,
    filePath,
    experimentalLsp,
    lspEnabledForLanguage,
    inlayHintsEnabled,
    tabId,
    lspCompletionCompartmentRef,
    lspDefinitionCompartmentRef,
    lspHoverCompartmentRef,
    lspReferencesCompartmentRef,
    lspRenameCompartmentRef,
    lspSignatureHelpCompartmentRef,
    lspDocumentSymbolsCompartmentRef,
    lspInlayHintsCompartmentRef,
  });

  useEditorSearchEvents({ viewRef, tabId });

  useEditorLanguageSync({
    viewRef,
    fileName,
    canComplete,
    completionDebounce,
    completionTriggerCharacters,
    nextEdit,
    filePath,
    activeProvider,
    activeModel,
    providerConfig,
  });

  useBlameGutter({
    viewRef,
    blameEnabled,
    blamePath,
    blameLines,
    filePath,
    tabId,
  });

  useGitChangeGutter({ view: editorView, filePath, tabId });

  useEditorDisplaySettings(editorView);
  useDebugEditorDecorations(editorView, filePath);

  return (
    <div className="flex h-full w-full flex-col">
      <div className="relative min-h-0 flex-1">
        <StickyLinesOverlay getView={getEditorView} enabled={stickyLines} />
        <div
          ref={containerRef}
          data-file-path={filePath}
          className="h-full w-full"
          onBlur={(e) => {
            const related = e.relatedTarget as HTMLElement | null;
            if (related && containerRef.current?.contains(related)) {
              return;
            }
            handleBlur();
          }}
        />
      </div>
    </div>
  );
}
