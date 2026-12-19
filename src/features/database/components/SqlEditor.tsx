import { useEffect, useRef, type RefObject } from "react";
import { autocompletion, completionKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { sql, type SQLNamespace } from "@codemirror/lang-sql";
import { Compartment, EditorState, Prec, type Extension } from "@codemirror/state";
import { drawSelection, EditorView, keymap, lineNumbers } from "@codemirror/view";

import { searchExtension } from "@/features/editor/components/extensions/search";
import {
  createEditorFontStyleExtension,
  editorBaseTheme,
  pragmaDarkTheme,
} from "@/shared/lib/theme/editor-theme";
import { useSettingsStore } from "@/shared/stores/settings";

import { defaultSchema, ENGINES } from "../engines";
import type { DatabaseSchema, DatabaseTarget } from "../types";

function language(target: DatabaseTarget, schemas: DatabaseSchema[]): Extension {
  const namespace: SQLNamespace = Object.fromEntries(
    schemas.map((schema) => [
      schema.name,
      Object.fromEntries(
        schema.tables.map((table) => [table.name, table.columns.map((column) => column.name)]),
      ),
    ]),
  );
  return sql({
    dialect: ENGINES[target.engine].dialect,
    schema: namespace,
    defaultSchema: defaultSchema(target) ?? undefined,
    upperCaseKeywords: true,
  });
}

export interface SqlEditorHandle {
  text: () => string;
  selection: () => { from: number; to: number };
  /** Adds a statement at the end and puts the cursor behind it. */
  append: (statement: string) => void;
}

interface SqlEditorProps {
  initialSql: string;
  target: DatabaseTarget;
  schemas: DatabaseSchema[];
  onChange: (sql: string) => void;
  onRun: () => void;
  onRunAll: () => void;
  handleRef: RefObject<SqlEditorHandle | null>;
}

/** The SQL editor of a console: highlighting, completion of tables and columns, run shortcuts. */
export function SqlEditor({
  initialSql,
  target,
  schemas,
  onChange,
  onRun,
  onRunAll,
  handleRef,
}: SqlEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const languageRef = useRef(new Compartment());
  const fontRef = useRef(new Compartment());
  const callbacks = useRef({ onChange, onRun, onRunAll });
  callbacks.current = { onChange, onRun, onRunAll };
  const fontSize = useSettingsStore((s) => s.editor.fontSize);
  const fontFamily = useSettingsStore((s) => s.editor.fontFamily);

  useEffect(() => {
    if (!hostRef.current) return;
    const view = new EditorView({
      parent: hostRef.current,
      state: EditorState.create({
        doc: initialSql,
        selection: { anchor: initialSql.length },
        extensions: [
          Prec.highest(
            keymap.of([
              {
                key: "Mod-Shift-Enter",
                run: () => {
                  callbacks.current.onRunAll();
                  return true;
                },
              },
              {
                key: "Mod-Enter",
                run: () => {
                  callbacks.current.onRun();
                  return true;
                },
              },
            ]),
          ),
          lineNumbers(),
          history(),
          drawSelection(),
          autocompletion(),
          searchExtension(),
          keymap.of([...completionKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
          languageRef.current.of([]),
          fontRef.current.of([]),
          pragmaDarkTheme,
          editorBaseTheme,
          EditorView.contentAttributes.of({ "aria-label": "SQL" }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) callbacks.current.onChange(update.state.doc.toString());
          }),
        ],
      }),
    });
    viewRef.current = view;
    handleRef.current = {
      text: () => view.state.doc.toString(),
      selection: () => view.state.selection.main,
      append: (statement) => {
        const { doc } = view.state;
        const gap = doc.length === 0 || doc.line(doc.lines).length === 0 ? "" : "\n";
        const insert = `${gap}${statement};`;
        view.dispatch({
          changes: { from: doc.length, insert },
          selection: { anchor: doc.length + insert.length },
          scrollIntoView: true,
        });
        view.focus();
      },
    };
    view.focus();
    return () => {
      view.destroy();
      viewRef.current = null;
      handleRef.current = null;
    };
    // The editor keeps its own text from here on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: languageRef.current.reconfigure(language(target, schemas)),
    });
  }, [target, schemas]);

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: fontRef.current.reconfigure(createEditorFontStyleExtension(fontSize, fontFamily)),
    });
  }, [fontSize, fontFamily]);

  return <div ref={hostRef} className="h-full min-h-0 overflow-hidden" />;
}
