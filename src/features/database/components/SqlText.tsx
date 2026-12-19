import { useEffect, useRef } from "react";
import { Copy } from "@phosphor-icons/react";
import { sql, type SQLDialect } from "@codemirror/lang-sql";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import { Button } from "@/shared/components/ui/button";
import { copyToClipboard } from "@/shared/lib/clipboard";
import {
  createEditorFontStyleExtension,
  editorBaseTheme,
  pragmaDarkTheme,
} from "@/shared/lib/theme/editor-theme";
import { useSettingsStore } from "@/shared/stores/settings";

/** SQL to read and copy. */
export function SqlText({ sql: text, dialect }: { sql: string; dialect: SQLDialect }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const fontSize = useSettingsStore((s) => s.editor.fontSize);
  const fontFamily = useSettingsStore((s) => s.editor.fontFamily);

  useEffect(() => {
    if (!hostRef.current) return;
    const view = new EditorView({
      parent: hostRef.current,
      state: EditorState.create({
        doc: text,
        extensions: [
          EditorState.readOnly.of(true),
          EditorView.lineWrapping,
          sql({ dialect }),
          pragmaDarkTheme,
          editorBaseTheme,
          createEditorFontStyleExtension(fontSize, fontFamily),
        ],
      }),
    });
    return () => view.destroy();
  }, [text, dialect, fontSize, fontFamily]);

  return (
    <div className="relative h-full min-h-0">
      <div ref={hostRef} className="h-full overflow-hidden" />
      <Button
        variant="outline"
        size="sm"
        className="absolute top-2 right-4 bg-bg-root"
        onClick={() => void copyToClipboard(text)}
      >
        <Copy size={12} />
        Copy
      </Button>
    </div>
  );
}
