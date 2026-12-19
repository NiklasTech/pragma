import { useEffect, useState } from "react";
import type { DiagramPlugin, MathPlugin } from "streamdown";

import { hasShortcodes } from "./emoji";
import { hasMermaid, mayHaveMath } from "./extensions";

interface LoadedPlugins {
  math?: MathPlugin;
  mermaid?: DiagramPlugin;
}

interface PreviewPlugins {
  plugins: LoadedPlugins;
  /** GitHub's shortcodes, once a document with shortcodes needs them. */
  emoji: Record<string, string> | null;
}

let mathPlugin: Promise<MathPlugin> | null = null;
let mermaidPlugin: Promise<DiagramPlugin> | null = null;

// KaTeX and Mermaid are large, so they load the first time a document needs them.
function loadMath(): Promise<MathPlugin> {
  mathPlugin ??= Promise.all([import("@streamdown/math"), import("katex/dist/katex.min.css")]).then(
    ([{ createMathPlugin }]) => createMathPlugin({ singleDollarTextMath: true }),
  );
  return mathPlugin;
}

export function loadMermaid(): Promise<DiagramPlugin> {
  mermaidPlugin ??= import("@streamdown/mermaid").then(({ createMermaidPlugin }) =>
    // GitHub draws diagrams in Mermaid's own look.
    createMermaidPlugin({ useMermaidDefaults: true }),
  );
  return mermaidPlugin;
}

/** The math and diagram plugins this document needs, once they have loaded. */
export function usePreviewPlugins(body: string): PreviewPlugins {
  const needsMath = mayHaveMath(body);
  const needsMermaid = hasMermaid(body);
  const needsEmoji = hasShortcodes(body);
  const [plugins, setPlugins] = useState<LoadedPlugins>({});
  const [emoji, setEmoji] = useState<Record<string, string> | null>(null);

  useEffect(() => {
    let current = true;
    if (needsMath && !plugins.math) {
      void loadMath().then((math) => current && setPlugins((loaded) => ({ ...loaded, math })));
    }
    if (needsMermaid && !plugins.mermaid) {
      void loadMermaid().then(
        (mermaid) => current && setPlugins((loaded) => ({ ...loaded, mermaid })),
      );
    }
    return () => {
      current = false;
    };
  }, [needsMath, needsMermaid, plugins.math, plugins.mermaid]);

  useEffect(() => {
    if (!needsEmoji || emoji) return;
    let current = true;
    void import("gemoji").then(({ nameToEmoji }) => current && setEmoji(nameToEmoji));
    return () => {
      current = false;
    };
  }, [needsEmoji, emoji]);

  return { plugins, emoji };
}
