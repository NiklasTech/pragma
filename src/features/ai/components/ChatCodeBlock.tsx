"use client";

import { createContext, memo, useContext, useEffect, useRef, useState } from "react";
import { ArrowRight, Check, Copy, GitDiff, Terminal } from "@phosphor-icons/react";

import { Button } from "@/shared/components/ui/button";
import { cn } from "@/shared/lib/utils";
import { injectIntoActivePty } from "@/shared/lib/terminal";
import { applyChatCodeBlock } from "../context/applyFromChat";
import type { ResolvedApplyTarget } from "../context/applyTargets";
import { useChatApplyTarget } from "./ChatApplyContext";
import { Shimmer } from "./Shimmer";
import {
  highlight,
  isHighlightable,
  type HighlightedNode,
} from "@/shared/lib/editor/chat-code-lezer";

const StreamingCtx = createContext(false);
export const ChatStreamingProvider = StreamingCtx.Provider;

const POSIX_SHELL = new Set(["bash", "sh", "zsh", "shell", "console", "shellscript"]);
const WINDOWS_SHELL = new Set(["powershell", "pwsh", "ps1", "ps", "cmd", "bat", "batch"]);
const SHELL_LANGS = new Set([...POSIX_SHELL, ...WINDOWS_SHELL]);

function shellPrompt(lang: string): string {
  if (WINDOWS_SHELL.has(lang)) {
    return lang === "cmd" || lang === "bat" || lang === "batch" ? ">" : "PS>";
  }
  return "$";
}

function normalizeLangLabel(raw: string): string {
  const lower = raw.toLowerCase();
  if (POSIX_SHELL.has(lower)) return "bash";
  if (lower === "pwsh" || lower === "ps1" || lower === "ps") return "powershell";
  if (lower === "bat" || lower === "batch") return "cmd";
  return lower || "text";
}

export type ChatCodeBlockProps = {
  code: string;
  lang: string | null;
};

export function ChatCodeBlock({ code, lang }: ChatCodeBlockProps) {
  const streaming = useContext(StreamingCtx);
  const applyTarget = useChatApplyTarget(code);
  const label = normalizeLangLabel(lang ?? "");

  if (streaming) {
    return <GeneratingPlaceholder label={label} />;
  }

  if (SHELL_LANGS.has(label)) {
    return <CommandCard code={code} lang={label} />;
  }

  return <FinalizedCodeBlock code={code} lang={label} applyTarget={applyTarget} />;
}

function GeneratingPlaceholder({ label }: { label: string }) {
  return (
    <div className="not-prose my-2 flex items-center gap-2 rounded-lg border border-border bg-bg-hover/30 px-3 py-2 text-ui-xs text-fg-muted">
      <span className="inline-block size-1.5 animate-pulse rounded-full bg-fg-muted/60" />
      <Shimmer duration={1.2}>
        {label === "text" ? "Generating code…" : `Generating ${label}…`}
      </Shimmer>
    </div>
  );
}

function BlockChrome({
  label,
  code,
  applyTarget,
  children,
}: {
  label: string;
  code: string;
  applyTarget?: ResolvedApplyTarget;
  children: React.ReactNode;
}) {
  return (
    <div className="not-prose my-2 overflow-hidden rounded-lg border border-border bg-bg-hover/30">
      <div className="flex items-center justify-between gap-2 border-b border-border bg-bg-hover/20 px-3 py-1">
        <span className="font-mono text-ui-xs uppercase tracking-wide text-fg-muted">{label}</span>
        <div className="flex items-center gap-1">
          {applyTarget && <ApplyButton target={applyTarget} />}
          <CopyButton text={code} />
        </div>
      </div>
      <div className="overflow-x-auto">{children}</div>
    </div>
  );
}

function FinalizedCodeBlock({
  code,
  lang,
  applyTarget,
}: {
  code: string;
  lang: string;
  applyTarget?: ResolvedApplyTarget;
}) {
  if (!isHighlightable(lang)) {
    return (
      <BlockChrome label={lang} code={code} applyTarget={applyTarget}>
        <pre className="m-0 px-3 py-2.5 font-mono text-ui-sm leading-relaxed text-fg-default">
          {code}
        </pre>
      </BlockChrome>
    );
  }

  return (
    <BlockChrome label={lang} code={code} applyTarget={applyTarget}>
      <HighlightedPre code={code} lang={lang} />
    </BlockChrome>
  );
}

const HighlightedPre = memo(function HighlightedPre({
  code,
  lang,
}: {
  code: string;
  lang: string;
}) {
  const [nodes, setNodes] = useState<HighlightedNode[] | null>(null);
  const cancelRef = useRef(false);

  useEffect(() => {
    cancelRef.current = false;
    let cancelled = false;

    highlight(code, lang)
      .then((result) => {
        if (cancelled || cancelRef.current) return;
        setNodes(result);
      })
      .catch(() => {
        if (cancelled) return;
        setNodes(null);
      });

    return () => {
      cancelled = true;
      cancelRef.current = true;
    };
  }, [code, lang]);

  if (!nodes) {
    return (
      <pre className="m-0 px-3 py-2.5 font-mono text-ui-sm leading-relaxed text-fg-default">
        {code}
      </pre>
    );
  }

  return (
    <pre className="m-0 px-3 py-2.5 font-mono text-ui-sm leading-relaxed text-fg-default">
      {nodes.map((node, index) =>
        node.kind === "break" ? (
          <span key={index}>{"\n"}</span>
        ) : (
          <span key={index} className={node.cls || undefined}>
            {node.value}
          </span>
        ),
      )}
    </pre>
  );
});

function CommandCard({ code, lang }: { code: string; lang: string }) {
  const isMultiline = code.includes("\n");
  const prompt = shellPrompt(lang);

  return (
    <div className="not-prose my-2 overflow-hidden rounded-lg border border-border bg-bg-hover/40">
      <div className="flex items-center justify-between gap-2 px-3 py-1.5">
        <span className="font-mono text-ui-xs uppercase tracking-wide text-fg-muted">
          {normalizeLangLabel(lang)}
        </span>
        <div className="flex items-center gap-1">
          <RunInTerminalButton command={code} />
          <CopyButton text={code} />
        </div>
      </div>
      <div className="border-t border-border bg-bg-root/40">
        <pre
          className={cn(
            "m-0 overflow-x-auto px-3 py-2 font-mono text-ui-sm leading-relaxed text-fg-default",
            isMultiline ? "whitespace-pre" : "whitespace-pre-wrap",
          )}
        >
          {code.split("\n").map((line, index) => (
            <span key={index} className="flex">
              <span className="mr-2 select-none text-fg-subtle">{prompt}</span>
              <span>{line}</span>
            </span>
          ))}
        </pre>
      </div>
    </div>
  );
}

function RunInTerminalButton({ command }: { command: string }) {
  const [sent, setSent] = useState(false);
  const timeoutRef = useRef<number>(0);

  useEffect(() => () => window.clearTimeout(timeoutRef.current), []);

  const onRun = () => {
    const ok = injectIntoActivePty(command);
    if (!ok) return;
    setSent(true);
    timeoutRef.current = window.setTimeout(() => setSent(false), 1500);
  };

  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      onClick={onRun}
      className="h-5 gap-1 px-1.5 text-ui-xs font-medium text-fg-muted hover:text-fg-default"
      aria-label="Run in active terminal"
      title="Run in active terminal"
    >
      {sent ? <Terminal size={11} weight="bold" /> : <ArrowRight size={11} weight="bold" />}
      <span>{sent ? "Sent" : "Run"}</span>
    </Button>
  );
}

function ApplyButton({ target }: { target: ResolvedApplyTarget }) {
  const [busy, setBusy] = useState(false);

  const onApply = async () => {
    setBusy(true);
    try {
      await applyChatCodeBlock(target);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      onClick={() => void onApply()}
      disabled={busy}
      className="h-5 gap-1 px-1.5 text-ui-xs font-medium text-fg-muted hover:text-fg-default"
      aria-label={`Review changes to ${target.name}`}
      title={`Review changes to ${target.path}`}
    >
      <GitDiff size={11} weight="bold" />
      <span>Apply</span>
    </Button>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const timeoutRef = useRef<number>(0);

  useEffect(() => () => window.clearTimeout(timeoutRef.current), []);

  const onCopy = async () => {
    if (!navigator?.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      timeoutRef.current = window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Ignore clipboard errors.
    }
  };

  return (
    <Button
      type="button"
      size="icon"
      variant="ghost"
      onClick={onCopy}
      className="size-5 shrink-0 text-fg-muted hover:text-fg-default"
      aria-label="Copy code"
      title="Copy code"
    >
      {copied ? <Check size={11} weight="bold" /> : <Copy size={11} />}
    </Button>
  );
}
