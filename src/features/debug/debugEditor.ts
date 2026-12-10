import { useEffect } from "react";
import {
  Decoration,
  EditorView,
  hoverTooltip,
  WidgetType,
  type DecorationSet,
} from "@codemirror/view";
import { StateEffect, StateField, type Extension, type Range } from "@codemirror/state";

import { dapEvaluate } from "./client";
import { expressionAt, inlineValues, type InlineValue } from "./inlineValues";
import { useDebugStore } from "./store";

interface PausedView {
  line: number;
  values: InlineValue[];
}

const setPausedViewEffect = StateEffect.define<PausedView | null>();

class InlineValueWidget extends WidgetType {
  constructor(readonly text: string) {
    super();
  }

  override eq(other: InlineValueWidget): boolean {
    return other.text === this.text;
  }

  override toDOM(): HTMLElement {
    const element = document.createElement("span");
    element.className = "cm-debug-inline-value";
    element.textContent = this.text;
    return element;
  }
}

const pausedLine = Decoration.line({ class: "cm-debug-paused-line" });

const pausedViewField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(decorations, tr) {
    for (const effect of tr.effects) {
      if (!effect.is(setPausedViewEffect)) continue;
      const view = effect.value;
      const { doc } = tr.state;
      if (!view || view.line > doc.lines) return Decoration.none;
      const ranges: Range<Decoration>[] = [pausedLine.range(doc.line(view.line).from)];
      for (const value of view.values) {
        if (value.line > doc.lines) continue;
        const widget = Decoration.widget({ widget: new InlineValueWidget(value.text), side: 1 });
        ranges.push(widget.range(doc.line(value.line).to));
      }
      return Decoration.set(ranges, true);
    }
    return decorations.map(tr.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});

const debugHover = hoverTooltip(async (view, pos) => {
  const { status, isStopped, selectedFrameId, activeSessionId } = useDebugStore.getState();
  if (!activeSessionId || status !== "running" || !isStopped || selectedFrameId === null) {
    return null;
  }
  const line = view.state.doc.lineAt(pos);
  const found = expressionAt(line.text, pos - line.from);
  if (!found) return null;
  let value: string;
  try {
    value = (await dapEvaluate(activeSessionId, found.text, selectedFrameId, "hover")).result;
  } catch {
    return null;
  }
  return {
    pos: line.from + found.from,
    end: line.from + found.to,
    above: true,
    create: () => {
      const dom = document.createElement("div");
      dom.className = "cm-debug-hover";
      dom.textContent = `${found.text} = ${value}`;
      return { dom };
    },
  };
});

/** The paused line, the values beside the lines before it, and hover to evaluate. */
export function debugEditorExtension(): Extension {
  return [
    pausedViewField,
    debugHover,
    EditorView.baseTheme({
      ".cm-debug-paused-line": {
        backgroundColor: "color-mix(in srgb, var(--color-status-warning) 18%, transparent)",
      },
      ".cm-debug-inline-value": {
        marginLeft: "2em",
        color: "var(--color-syntax-comment)",
        fontStyle: "italic",
      },
      ".cm-debug-hover": {
        padding: "2px 6px",
        whiteSpace: "pre-wrap",
        maxWidth: "60ch",
      },
    }),
  ];
}

/** What the editor of `filePath` shows for the selected frame, or null when it is elsewhere. */
function pausedViewFor(filePath: string, lineText: (line: number) => string): PausedView | null {
  const { status, isStopped, frames, selectedFrameId, scopes, variables } =
    useDebugStore.getState();
  if (status !== "running" || !isStopped) return null;
  const frame = frames.find((item) => item.id === selectedFrameId);
  if (!frame || frame.source?.path !== filePath) return null;
  const frameVariables = (scopes[frame.id] ?? [])
    .filter((scope) => !scope.expensive)
    .flatMap((scope) => variables[scope.variablesReference] ?? []);
  return { line: frame.line, values: inlineValues(lineText, frame.line, frameVariables) };
}

/** Keeps the editor's paused line and inline values in step with the debug session. */
export function useDebugEditorDecorations(view: EditorView | null, filePath: string): void {
  useEffect(() => {
    if (!view) return;
    const requested = new Set<number>();
    const update = () => {
      const { doc } = view.state;
      const paused = pausedViewFor(filePath, (line) =>
        line >= 1 && line <= doc.lines ? doc.line(line).text : "",
      );
      // The values need the frame's variables, which the Variables section may not have loaded.
      const { selectedFrameId, scopes, variables, loadVariables } = useDebugStore.getState();
      if (paused && selectedFrameId !== null) {
        for (const scope of scopes[selectedFrameId] ?? []) {
          const ref = scope.variablesReference;
          if (!scope.expensive && !variables[ref] && !requested.has(ref)) {
            requested.add(ref);
            void loadVariables(ref);
          }
        }
      }
      view.dispatch({ effects: setPausedViewEffect.of(paused) });
    };
    update();
    return useDebugStore.subscribe((state, previous) => {
      if (
        state.isStopped !== previous.isStopped ||
        state.status !== previous.status ||
        state.frames !== previous.frames ||
        state.selectedFrameId !== previous.selectedFrameId ||
        state.scopes !== previous.scopes ||
        state.variables !== previous.variables
      ) {
        update();
      }
    });
  }, [view, filePath]);
}
