import { useEffect } from "react";
import { useEditorStore, type EditorTab } from "@/shared/stores/editor";
import { detectLanguage } from "@/shared/lib/language";
import { useProblemsStore, type Problem } from "@/shared/stores/problems";

const LONG_LINE_THRESHOLD = 120;

/** In prose a paragraph is one long line; text and data files have no known language. */
function isCode(fileName: string): boolean {
  const language = detectLanguage(fileName);
  return language !== undefined && language !== "markdown";
}

function buildId(filePath: string, line: number, code: string): string {
  return `${filePath}:${line}:${code}`;
}

export function collectPragmaDiagnostics(tabs: EditorTab[]): Problem[] {
  const problems: Problem[] = [];

  for (const tab of tabs) {
    if (tab.kind !== "file") continue;
    const checkLength = isCode(tab.name);
    const lines = tab.content.split("\n");
    lines.forEach((line, index) => {
      const lineNumber = index + 1;
      const trimmed = line.trim();

      if (trimmed.includes("TODO")) {
        problems.push({
          id: buildId(tab.path, lineNumber, "todo"),
          severity: "info",
          message: trimmed,
          filePath: tab.path,
          line: lineNumber,
          column: line.indexOf("TODO") + 1,
          source: "pragma",
        });
      }

      if (trimmed.includes("FIXME")) {
        problems.push({
          id: buildId(tab.path, lineNumber, "fixme"),
          severity: "warning",
          message: trimmed,
          filePath: tab.path,
          line: lineNumber,
          column: line.indexOf("FIXME") + 1,
          source: "pragma",
        });
      }

      if (checkLength && line.length > LONG_LINE_THRESHOLD) {
        problems.push({
          id: buildId(tab.path, lineNumber, "long-line"),
          severity: "warning",
          message: `Line exceeds ${LONG_LINE_THRESHOLD} characters`,
          filePath: tab.path,
          line: lineNumber,
          column: LONG_LINE_THRESHOLD,
          source: "pragma",
        });
      }
    });
  }

  return problems;
}

function useDiagnostics() {
  const tabs = useEditorStore((s) => s.tabs);
  const setPragmaDiagnostics = useProblemsStore((s) => s.setPragmaDiagnostics);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      setPragmaDiagnostics(collectPragmaDiagnostics(tabs));
    }, 400);
    return () => window.clearTimeout(handle);
  }, [tabs, setPragmaDiagnostics]);
}

export function DiagnosticsHost() {
  useDiagnostics();
  return null;
}
