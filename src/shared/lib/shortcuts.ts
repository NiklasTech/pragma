export type ModifierKey = "ctrl" | "meta" | "shift" | "alt";

export interface ShortcutBinding {
  key?: string;
  code?: string;
  ctrl?: boolean;
  meta?: boolean;
  shift?: boolean;
  alt?: boolean;
}

export type ShortcutActionCategory = "file" | "edit" | "view" | "search" | "ai" | "chat";

export interface ShortcutAction {
  id: string;
  label: string;
  category: ShortcutActionCategory;
  default: ShortcutBinding | ((isMac: boolean) => ShortcutBinding | null);
}

export const SHORTCUT_ACTIONS = [
  {
    id: "file.open" as const,
    label: "Open File",
    category: "file" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      code: "KeyO",
    }),
  },
  {
    id: "file.openFolder" as const,
    label: "Open Folder",
    category: "file" as const,
    default: (): ShortcutBinding | null => null,
  },
  {
    id: "file.save" as const,
    label: "Save File",
    category: "file" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      code: "KeyS",
    }),
  },
  {
    id: "file.closeTab" as const,
    label: "Close Tab",
    category: "file" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      code: "KeyW",
    }),
  },
  {
    id: "file.reopenClosedTab" as const,
    label: "Reopen Closed Tab",
    category: "file" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      shift: true,
      code: "KeyT",
    }),
  },
  {
    id: "file.goToFile" as const,
    label: "Go to File",
    category: "file" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      code: "KeyP",
    }),
  },
  {
    id: "session.quickStart" as const,
    label: "Start a New Task",
    category: "file" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      code: "KeyN",
    }),
  },
  {
    id: "view.gitHistory" as const,
    label: "Show Git History",
    category: "view" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      shift: true,
      code: "KeyH",
    }),
  },
  {
    id: "edit.editWithAI" as const,
    label: "Edit Selection with AI",
    category: "edit" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      code: "KeyL",
    }),
  },
  {
    id: "view.toggleSidebar" as const,
    label: "Toggle Sidebar",
    category: "view" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      code: "KeyB",
    }),
  },
  {
    id: "view.toggleTerminal" as const,
    label: "Toggle Terminal",
    category: "view" as const,
    // Backquote sits on a different key on ISO Mac keyboards, so macOS uses Cmd+J like VS Code.
    default: (isMac: boolean): ShortcutBinding =>
      isMac ? { meta: true, code: "KeyJ" } : { ctrl: true, code: "Backquote" },
  },
  {
    id: "view.newTerminalTab" as const,
    label: "New Terminal Tab",
    category: "view" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      code: "KeyT",
    }),
  },
  {
    id: "view.showActivity" as const,
    label: "Show Activity",
    category: "view" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      alt: true,
      code: "Digit0",
    }),
  },
  {
    id: "pane.focusLeft" as const,
    label: "Focus Pane Left",
    category: "view" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      alt: true,
      key: "ArrowLeft",
    }),
  },
  {
    id: "pane.focusRight" as const,
    label: "Focus Pane Right",
    category: "view" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      alt: true,
      key: "ArrowRight",
    }),
  },
  {
    id: "pane.focusUp" as const,
    label: "Focus Pane Above",
    category: "view" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      alt: true,
      key: "ArrowUp",
    }),
  },
  {
    id: "pane.focusDown" as const,
    label: "Focus Pane Below",
    category: "view" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      alt: true,
      key: "ArrowDown",
    }),
  },
  {
    id: "pane.splitRight" as const,
    label: "Split Pane Right",
    category: "view" as const,
    default: (isMac: boolean): ShortcutBinding =>
      isMac ? { meta: true, code: "KeyD" } : { ctrl: true, alt: true, code: "KeyD" },
  },
  {
    id: "pane.splitDown" as const,
    label: "Split Pane Down",
    category: "view" as const,
    default: (isMac: boolean): ShortcutBinding =>
      isMac
        ? { meta: true, shift: true, code: "KeyD" }
        : { ctrl: true, alt: true, shift: true, code: "KeyD" },
  },
  {
    id: "pane.toggleZoom" as const,
    label: "Zoom Pane",
    category: "view" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      shift: true,
      key: "Enter",
    }),
  },
  {
    id: "view.openSettings" as const,
    label: "Open Settings",
    category: "view" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      code: "Comma",
    }),
  },
  {
    id: "view.switchToAgents" as const,
    label: "Show Agents Tab",
    category: "view" as const,
    default: (): ShortcutBinding | null => null,
  },
  {
    id: "view.switchToEditor" as const,
    label: "Show Code Tab",
    category: "view" as const,
    default: (): ShortcutBinding | null => null,
  },
  {
    id: "view.toggleUiMode" as const,
    label: "Switch Between Agents and Code",
    category: "view" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      shift: true,
      code: "KeyE",
    }),
  },
  {
    id: "search.findInFiles" as const,
    label: "Find in Files",
    category: "search" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      shift: true,
      code: "KeyF",
    }),
  },
  {
    id: "search.find" as const,
    label: "Find in File",
    category: "search" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      code: "KeyF",
    }),
  },
  {
    id: "search.replace" as const,
    label: "Replace in File",
    category: "search" as const,
    // Cmd+H hides the app on macOS.
    default: (isMac: boolean): ShortcutBinding =>
      isMac ? { meta: true, alt: true, code: "KeyF" } : { ctrl: true, code: "KeyH" },
  },
  {
    id: "ai.toggle" as const,
    label: "Toggle AI Chat",
    category: "ai" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      shift: true,
      code: "KeyA",
    }),
  },
  {
    id: "view.commandPalette" as const,
    label: "Open Command Palette",
    category: "view" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      shift: true,
      code: "KeyP",
    }),
  },
  {
    id: "chat.send" as const,
    label: "Send Chat Message",
    category: "chat" as const,
    default: (): ShortcutBinding => ({ key: "Enter" }),
  },
  {
    id: "editor.formatDocument" as const,
    label: "Format Document",
    category: "edit" as const,
    default: (): ShortcutBinding => ({ shift: true, alt: true, code: "KeyF" }),
  },
  {
    id: "tab.next" as const,
    label: "Next Tab",
    category: "view" as const,
    default: (): ShortcutBinding => ({ ctrl: true, key: "Tab" }),
  },
  {
    id: "tab.prev" as const,
    label: "Previous Tab",
    category: "view" as const,
    default: (): ShortcutBinding => ({ ctrl: true, shift: true, key: "Tab" }),
  },
  {
    id: "view.focusCommandLine" as const,
    label: "Focus Command Line",
    category: "view" as const,
    // Ctrl+K deletes to the line end in shells, so other systems add Alt.
    default: (isMac: boolean): ShortcutBinding =>
      isMac ? { meta: true, code: "KeyK" } : { ctrl: true, alt: true, code: "KeyK" },
  },
  {
    id: "repository.select1" as const,
    label: "Go to Repository 1",
    category: "view" as const,
    // Ctrl+Alt types characters on many keyboards, so other systems use Alt alone.
    default: (isMac: boolean): ShortcutBinding =>
      isMac ? { meta: true, alt: true, code: "Digit1" } : { alt: true, code: "Digit1" },
  },
  {
    id: "repository.select2" as const,
    label: "Go to Repository 2",
    category: "view" as const,
    // Ctrl+Alt types characters on many keyboards, so other systems use Alt alone.
    default: (isMac: boolean): ShortcutBinding =>
      isMac ? { meta: true, alt: true, code: "Digit2" } : { alt: true, code: "Digit2" },
  },
  {
    id: "repository.select3" as const,
    label: "Go to Repository 3",
    category: "view" as const,
    // Ctrl+Alt types characters on many keyboards, so other systems use Alt alone.
    default: (isMac: boolean): ShortcutBinding =>
      isMac ? { meta: true, alt: true, code: "Digit3" } : { alt: true, code: "Digit3" },
  },
  {
    id: "repository.select4" as const,
    label: "Go to Repository 4",
    category: "view" as const,
    // Ctrl+Alt types characters on many keyboards, so other systems use Alt alone.
    default: (isMac: boolean): ShortcutBinding =>
      isMac ? { meta: true, alt: true, code: "Digit4" } : { alt: true, code: "Digit4" },
  },
  {
    id: "repository.select5" as const,
    label: "Go to Repository 5",
    category: "view" as const,
    // Ctrl+Alt types characters on many keyboards, so other systems use Alt alone.
    default: (isMac: boolean): ShortcutBinding =>
      isMac ? { meta: true, alt: true, code: "Digit5" } : { alt: true, code: "Digit5" },
  },
  {
    id: "repository.select6" as const,
    label: "Go to Repository 6",
    category: "view" as const,
    // Ctrl+Alt types characters on many keyboards, so other systems use Alt alone.
    default: (isMac: boolean): ShortcutBinding =>
      isMac ? { meta: true, alt: true, code: "Digit6" } : { alt: true, code: "Digit6" },
  },
  {
    id: "repository.select7" as const,
    label: "Go to Repository 7",
    category: "view" as const,
    // Ctrl+Alt types characters on many keyboards, so other systems use Alt alone.
    default: (isMac: boolean): ShortcutBinding =>
      isMac ? { meta: true, alt: true, code: "Digit7" } : { alt: true, code: "Digit7" },
  },
  {
    id: "repository.select8" as const,
    label: "Go to Repository 8",
    category: "view" as const,
    // Ctrl+Alt types characters on many keyboards, so other systems use Alt alone.
    default: (isMac: boolean): ShortcutBinding =>
      isMac ? { meta: true, alt: true, code: "Digit8" } : { alt: true, code: "Digit8" },
  },
  {
    id: "repository.select9" as const,
    label: "Go to Repository 9",
    category: "view" as const,
    // Ctrl+Alt types characters on many keyboards, so other systems use Alt alone.
    default: (isMac: boolean): ShortcutBinding =>
      isMac ? { meta: true, alt: true, code: "Digit9" } : { alt: true, code: "Digit9" },
  },
  {
    id: "tab.select1" as const,
    label: "Go to Tab 1",
    category: "view" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      code: "Digit1",
    }),
  },
  {
    id: "tab.select2" as const,
    label: "Go to Tab 2",
    category: "view" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      code: "Digit2",
    }),
  },
  {
    id: "tab.select3" as const,
    label: "Go to Tab 3",
    category: "view" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      code: "Digit3",
    }),
  },
  {
    id: "tab.select4" as const,
    label: "Go to Tab 4",
    category: "view" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      code: "Digit4",
    }),
  },
  {
    id: "tab.select5" as const,
    label: "Go to Tab 5",
    category: "view" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      code: "Digit5",
    }),
  },
  {
    id: "tab.select6" as const,
    label: "Go to Tab 6",
    category: "view" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      code: "Digit6",
    }),
  },
  {
    id: "tab.select7" as const,
    label: "Go to Tab 7",
    category: "view" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      code: "Digit7",
    }),
  },
  {
    id: "tab.select8" as const,
    label: "Go to Tab 8",
    category: "view" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      code: "Digit8",
    }),
  },
  {
    id: "tab.select9" as const,
    label: "Go to Tab 9",
    category: "view" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      code: "Digit9",
    }),
  },
  {
    id: "view.splitEditor" as const,
    label: "Split Editor",
    category: "view" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      code: "Backslash",
    }),
  },
  {
    id: "view.toggleProblems" as const,
    label: "Toggle Problems",
    category: "view" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      shift: true,
      code: "KeyM",
    }),
  },
  {
    id: "view.togglePreview" as const,
    label: "Toggle Preview",
    category: "view" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      shift: true,
      code: "KeyV",
    }),
  },
  {
    id: "debug.currentFile" as const,
    label: "Start / Continue Debugging",
    category: "view" as const,
    default: (): ShortcutBinding => ({ code: "F5" }),
  },
  {
    id: "debug.testAtCursor" as const,
    label: "Debug Test at Cursor",
    category: "view" as const,
    default: (): ShortcutBinding | null => null,
  },
  {
    id: "debug.stop" as const,
    label: "Stop Debugging",
    category: "view" as const,
    default: (): ShortcutBinding => ({ shift: true, code: "F5" }),
  },
  {
    id: "debug.attach" as const,
    label: "Attach to Process",
    category: "view" as const,
    default: (): ShortcutBinding | null => null,
  },
  {
    id: "debug.stepOver" as const,
    label: "Step Over",
    category: "view" as const,
    default: (): ShortcutBinding => ({ code: "F10" }),
  },
  {
    id: "debug.stepInto" as const,
    label: "Step Into",
    category: "view" as const,
    default: (): ShortcutBinding => ({ code: "F11" }),
  },
  {
    id: "debug.stepOut" as const,
    label: "Step Out",
    category: "view" as const,
    default: (): ShortcutBinding => ({ shift: true, code: "F11" }),
  },
  {
    id: "debug.toggleBreakpoint" as const,
    label: "Toggle Breakpoint",
    category: "view" as const,
    default: (): ShortcutBinding => ({ code: "F9" }),
  },
  {
    id: "terminal.previousCommand" as const,
    label: "Go to Previous Terminal Command",
    category: "view" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      key: "ArrowUp",
    }),
  },
  {
    id: "terminal.nextCommand" as const,
    label: "Go to Next Terminal Command",
    category: "view" as const,
    default: (isMac: boolean): ShortcutBinding => ({
      [isMac ? "meta" : "ctrl"]: true,
      key: "ArrowDown",
    }),
  },
  {
    id: "voice.holdToDictate" as const,
    label: "Hold to Dictate",
    category: "chat" as const,
    default: (): ShortcutBinding | null => null,
  },
  {
    id: "agent.toggle" as const,
    label: "Toggle Agent Mode",
    category: "ai" as const,
    default: (): ShortcutBinding | null => null,
  },
] satisfies ShortcutAction[];

export type ShortcutActionId = (typeof SHORTCUT_ACTIONS)[number]["id"];

/** Cmd/Ctrl+1 to 9 in tab order; terminals let them through to the app. */
export const TAB_SELECT_SHORTCUTS = [
  "tab.select1",
  "tab.select2",
  "tab.select3",
  "tab.select4",
  "tab.select5",
  "tab.select6",
  "tab.select7",
  "tab.select8",
  "tab.select9",
] as const satisfies readonly ShortcutActionId[];

/** The open repositories in the order of the bar. */
export const REPOSITORY_SELECT_SHORTCUTS = [
  "repository.select1",
  "repository.select2",
  "repository.select3",
  "repository.select4",
  "repository.select5",
  "repository.select6",
  "repository.select7",
  "repository.select8",
  "repository.select9",
] as const satisfies readonly ShortcutActionId[];

/** Keys that switch tabs and repositories, which terminals let through to the app. */
export const PLACE_SHORTCUTS: readonly ShortcutActionId[] = [
  ...TAB_SELECT_SHORTCUTS,
  ...REPOSITORY_SELECT_SHORTCUTS,
];

export type ShortcutMap = Record<ShortcutActionId, ShortcutBinding | null>;

export function getIsMac(): boolean {
  return typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent);
}

export function getIsWindows(): boolean {
  return typeof navigator !== "undefined" && /Windows/.test(navigator.userAgent);
}

export function getDefaultShortcuts(isMac: boolean): ShortcutMap {
  const map = {} as Record<ShortcutActionId, ShortcutBinding | null>;
  for (const action of SHORTCUT_ACTIONS) {
    const binding = typeof action.default === "function" ? action.default(isMac) : action.default;
    map[action.id] = binding;
  }
  return map;
}

export function matchShortcut(
  event: Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "shiftKey" | "altKey" | "key" | "code">,
  binding: ShortcutBinding | null | undefined,
): boolean {
  if (!binding) return false;

  if (
    !!event.ctrlKey !== !!binding.ctrl ||
    !!event.metaKey !== !!binding.meta ||
    !!event.shiftKey !== !!binding.shift ||
    !!event.altKey !== !!binding.alt
  ) {
    return false;
  }

  if (binding.code) {
    return event.code === binding.code;
  }

  if (binding.key) {
    return event.key === binding.key;
  }

  return false;
}

function canonicalKey(binding: ShortcutBinding): string {
  if (binding.code) {
    if (binding.code.startsWith("Key")) return binding.code.slice(3).toLowerCase();
    if (binding.code.startsWith("Digit")) return binding.code.slice(5).toLowerCase();
    return binding.code.toLowerCase();
  }
  return (binding.key ?? "").toLowerCase();
}

export function isConflict(
  a: ShortcutBinding | null | undefined,
  b: ShortcutBinding | null | undefined,
): boolean {
  if (!a || !b) return false;

  if (
    !!a.ctrl !== !!b.ctrl ||
    !!a.meta !== !!b.meta ||
    !!a.shift !== !!b.shift ||
    !!a.alt !== !!b.alt
  ) {
    return false;
  }

  return canonicalKey(a) === canonicalKey(b);
}

export function findConflictingAction(
  actionId: ShortcutActionId,
  binding: ShortcutBinding | null,
  shortcuts: ShortcutMap,
): ShortcutActionId | null {
  if (!binding) return null;

  for (const [id, other] of Object.entries(shortcuts)) {
    if (id === actionId) continue;
    if (isConflict(binding, other)) {
      return id as ShortcutActionId;
    }
  }

  return null;
}

const MODIFIER_SYMBOLS_MAC: Record<ModifierKey, string> = {
  meta: "⌘",
  alt: "⌥",
  shift: "⇧",
  ctrl: "⌃",
};

const MODIFIER_NAMES_OTHER: Record<ModifierKey, string> = {
  ctrl: "Ctrl",
  alt: "Alt",
  shift: "Shift",
  meta: "Win",
};

function formatKey(binding: ShortcutBinding): string {
  if (binding.code) {
    if (binding.code.startsWith("Key")) return binding.code.slice(3);
    if (binding.code.startsWith("Digit")) return binding.code.slice(5);
    if (binding.code.startsWith("Numpad")) return binding.code;
    switch (binding.code) {
      case "Comma":
        return ",";
      case "Period":
        return ".";
      case "Slash":
        return "/";
      case "Backquote":
        return "`";
      case "BracketLeft":
        return "[";
      case "BracketRight":
        return "]";
      case "Semicolon":
        return ";";
      case "Quote":
        return "'";
      case "Minus":
        return "-";
      case "Equal":
        return "=";
      case "Backslash":
        return "\\";
      default:
        return binding.code;
    }
  }

  if (binding.key) {
    if (binding.key.length === 1) return binding.key.toUpperCase();
    return binding.key;
  }

  return "?";
}

export function formatShortcut(
  binding: ShortcutBinding | null | undefined,
  isMac: boolean,
): string {
  if (!binding) return "None";

  const parts: string[] = [];
  const modifiers = isMac
    ? (["meta", "alt", "shift", "ctrl"] as ModifierKey[])
    : (["ctrl", "alt", "shift", "meta"] as ModifierKey[]);
  const labels = isMac ? MODIFIER_SYMBOLS_MAC : MODIFIER_NAMES_OTHER;

  for (const modifier of modifiers) {
    if (binding[modifier]) {
      parts.push(labels[modifier]);
    }
  }

  parts.push(formatKey(binding));
  return parts.join(isMac ? "" : "+");
}

const MODIFIER_KEYS = new Set(["Control", "Alt", "Shift", "Meta", "AltGraph"]);

export function isModifierKey(key: string): boolean {
  return MODIFIER_KEYS.has(key);
}

export function isValidBinding(binding: ShortcutBinding | null): binding is ShortcutBinding {
  if (!binding) return false;
  if (!binding.code && !binding.key) return false;
  if (binding.key && isModifierKey(binding.key)) return false;
  return true;
}
