import { create } from "zustand";

export type ProblemSeverity = "error" | "warning" | "info";

/// Problems from extensions carry `ext:<extensionId>` as their source.
export const EXTENSION_SOURCE_PREFIX = "ext:";

function keepsAcrossLspUpdates(problem: Problem): boolean {
  return problem.source === "pragma" || problem.source.startsWith(EXTENSION_SOURCE_PREFIX);
}

export interface Problem {
  id: string;
  severity: ProblemSeverity;
  message: string;
  filePath: string;
  line: number;
  column: number;
  endLine?: number;
  endColumn?: number;
  source: string;
}

interface ProblemsState {
  problems: Problem[];
}

interface ProblemsActions {
  setProblems: (problems: Problem[]) => void;
  setPragmaDiagnostics: (diagnostics: Problem[]) => void;
  setFileDiagnostics: (filePath: string, diagnostics: Problem[]) => void;
  /** Replaces the problems of one source for one file, leaving other sources alone. */
  setSourceDiagnostics: (filePath: string, source: string, diagnostics: Problem[]) => void;
  clearSourceDiagnostics: (source: string) => void;
  clearFileDiagnostics: (filePath: string) => void;
  clearProblems: () => void;
}

export const useProblemsStore = create<ProblemsState & ProblemsActions>((set) => ({
  problems: [],

  setProblems: (problems) => set({ problems }),

  setPragmaDiagnostics: (diagnostics) =>
    set((state) => {
      const nonPragma = state.problems.filter((p) => p.source !== "pragma");
      return { problems: [...nonPragma, ...diagnostics] };
    }),

  setFileDiagnostics: (filePath, diagnostics) =>
    set((state) => {
      const others = state.problems.filter(
        (p) => p.filePath !== filePath || keepsAcrossLspUpdates(p),
      );
      return { problems: [...others, ...diagnostics] };
    }),

  setSourceDiagnostics: (filePath, source, diagnostics) =>
    set((state) => {
      const others = state.problems.filter((p) => p.filePath !== filePath || p.source !== source);
      return { problems: [...others, ...diagnostics] };
    }),

  clearSourceDiagnostics: (source) =>
    set((state) => ({ problems: state.problems.filter((p) => p.source !== source) })),

  clearFileDiagnostics: (filePath) =>
    set((state) => ({
      problems: state.problems.filter((p) => p.filePath !== filePath),
    })),

  clearProblems: () => set({ problems: [] }),
}));
