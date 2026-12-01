import { create } from "zustand";

interface AgentPreviewState {
  /** The last Markdown or HTML file each agent session wrote. */
  lastFile: Record<string, string>;
  /** Files whose preview the user closed; they do not open again by themselves. */
  dismissed: string[];
  note: (sessionId: string, path: string) => void;
  dismiss: (path: string) => void;
  undismiss: (path: string) => void;
}

export const useAgentPreviewStore = create<AgentPreviewState>()((set) => ({
  lastFile: {},
  dismissed: [],
  note: (sessionId, path) =>
    set((state) =>
      state.lastFile[sessionId] === path
        ? {}
        : { lastFile: { ...state.lastFile, [sessionId]: path } },
    ),
  dismiss: (path) =>
    set((state) =>
      state.dismissed.includes(path) ? {} : { dismissed: [...state.dismissed, path] },
    ),
  undismiss: (path) =>
    set((state) => ({ dismissed: state.dismissed.filter((item) => item !== path) })),
}));
