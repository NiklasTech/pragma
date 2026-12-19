import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "@phosphor-icons/react";

import { highlight, type HighlightedNode } from "@/features/ai/components/chat-code-lezer";
import { Button } from "@/shared/components/ui/button";
import { copyToClipboard } from "@/shared/lib/clipboard";

import { githubClass, githubHighlighter } from "./githubHighlight";

const COPIED_MS = 1500;

function textAt(nodes: HighlightedNode[], index: number): string {
  const node = nodes[index];
  return node?.kind === "text" ? node.value : "";
}

/** A code block as on GitHub: no header, a copy button in the corner while the pointer is on it. */
export function CodeBlock({ code, lang, line }: { code: string; lang: string; line?: string }) {
  const [nodes, setNodes] = useState<HighlightedNode[] | null>(null);
  const [copied, setCopied] = useState(false);
  const timer = useRef(0);

  useEffect(() => {
    let current = true;
    void highlight(code, lang, githubHighlighter(lang))
      .then((result) => current && setNodes(result))
      .catch(() => current && setNodes(null));
    return () => {
      current = false;
    };
  }, [code, lang]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = async () => {
    await copyToClipboard(code);
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), COPIED_MS);
  };

  return (
    <div className="highlight group/code relative" data-line={line}>
      <pre>
        {nodes
          ? nodes.map((node, index) =>
              node.kind === "break" ? (
                "\n"
              ) : (
                <span
                  key={index}
                  className={githubClass(node.cls, lang, node.value, textAt(nodes, index + 1))}
                >
                  {node.value}
                </span>
              ),
            )
          : code}
      </pre>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={copied ? "Copied" : "Copy code"}
        title="Copy code"
        onClick={() => void copy()}
        className="absolute top-2 right-2 opacity-0 group-hover/code:opacity-100 focus-visible:opacity-100"
      >
        {copied ? <Check size={16} className="text-status-success" /> : <Copy size={16} />}
      </Button>
    </div>
  );
}
