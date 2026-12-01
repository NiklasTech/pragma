import { invoke } from "@tauri-apps/api/core";
import type { ComponentProps } from "react";
import { defaultRehypePlugins, Streamdown } from "streamdown";

import { MarkdownCode } from "@/features/ai/components/MarkdownCode";
import { cn } from "@/shared/lib/utils";

import { resolvePreviewUrl } from "./previewUrl";

type Components = NonNullable<ComponentProps<typeof Streamdown>["components"]>;
type RehypePlugins = NonNullable<ComponentProps<typeof Streamdown>["rehypePlugins"]>;

interface HastNode {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

/**
 * Makes relative image and link addresses absolute against the document before Streamdown's
 * hardening runs, which blocks addresses it cannot resolve.
 */
function resolveRelativeUrls(documentUrl: string | null) {
  return () => (tree: HastNode) => {
    const visit = (node: HastNode) => {
      const props = node.properties;
      if (node.type === "element" && props) {
        if (node.tagName === "img" && typeof props.src === "string") {
          props.src = resolvePreviewUrl(props.src, documentUrl);
        }
        if (node.tagName === "a" && typeof props.href === "string") {
          props.href = resolvePreviewUrl(props.href, documentUrl);
        }
      }
      node.children?.forEach(visit);
    };
    visit(tree);
  };
}

function rehypePlugins(documentUrl: string | null): RehypePlugins {
  const { harden, ...rest } = defaultRehypePlugins;
  return [...Object.values(rest), resolveRelativeUrls(documentUrl), harden];
}

const heading = "mt-8 mb-3 scroll-mt-4 font-semibold leading-tight text-fg-default first:mt-0";

/** Document styles for a Markdown file, like a rendered README: headings, tables, quotes, lists. */
const components: Components = {
  h1: ({ children }) => (
    <h1 className={cn(heading, "border-b border-border pb-2 text-[1.9em]")}>{children}</h1>
  ),
  h2: ({ children }) => (
    <h2 className={cn(heading, "border-b border-border pb-1.5 text-[1.5em]")}>{children}</h2>
  ),
  h3: ({ children }) => <h3 className={cn(heading, "text-[1.25em]")}>{children}</h3>,
  h4: ({ children }) => <h4 className={cn(heading, "text-[1.05em]")}>{children}</h4>,
  h5: ({ children }) => <h5 className={cn(heading, "text-[0.95em]")}>{children}</h5>,
  h6: ({ children }) => <h6 className={cn(heading, "text-[0.9em] text-fg-muted")}>{children}</h6>,
  p: ({ children }) => <p className="my-3 leading-7">{children}</p>,
  a: ({ href, children }) => (
    <a
      href={href}
      className="text-primary underline-offset-2 hover:underline"
      onClick={(event) => {
        // The preview is no browser: web links open outside, in-page links scroll.
        if (!href || href.startsWith("#")) return;
        event.preventDefault();
        if (/^https?:/i.test(href)) void invoke("open_external_url", { url: href });
      }}
    >
      {children}
    </a>
  ),
  // Task lists (`- [x] done`) show their checkbox instead of a bullet, like on GitHub.
  ul: ({ className, children }) => (
    <ul
      className={cn("my-3 pl-6", className?.includes("contains-task-list") ? "pl-1" : "list-disc")}
    >
      {children}
    </ul>
  ),
  ol: ({ children }) => <ol className="my-3 list-decimal pl-6">{children}</ol>,
  li: ({ className, children }) => (
    <li
      className={cn(
        "my-0.5 leading-7 marker:text-fg-muted",
        className?.includes("task-list-item") && "list-none [&>input]:mr-2",
      )}
    >
      {children}
    </li>
  ),
  blockquote: ({ children }) => (
    <blockquote className="my-4 border-l-4 border-border pl-4 text-fg-muted">{children}</blockquote>
  ),
  hr: () => <hr className="my-6 border-border" />,
  table: ({ children }) => (
    <div className="my-4 overflow-x-auto">
      <table className="w-full border-collapse text-left">{children}</table>
    </div>
  ),
  th: ({ children }) => (
    <th className="border border-border bg-bg-hover px-3 py-1.5 font-semibold">{children}</th>
  ),
  td: ({ children }) => <td className="border border-border px-3 py-1.5 align-top">{children}</td>,
  // An image without a size, such as an SVG with only a viewBox, would fill the whole width.
  img: ({ src, alt, width, height }) => (
    <img
      src={typeof src === "string" ? src : undefined}
      alt={alt ?? ""}
      width={width}
      height={height}
      className="my-2 inline-block h-auto max-h-80 max-w-full rounded"
    />
  ),
  code({ className, children }) {
    return <MarkdownCode className={className}>{children}</MarkdownCode>;
  },
  inlineCode({ children }) {
    return (
      <code className="rounded bg-bg-hover px-1.5 py-0.5 font-mono text-[0.88em] text-fg-default">
        {children}
      </code>
    );
  },
};

/**
 * A Markdown file rendered as a document. `documentUrl` is the file's local web address, so
 * relative images and links resolve like on a web page.
 */
export function MarkdownDocument({
  source,
  documentUrl,
}: {
  source: string;
  documentUrl: string | null;
}) {
  return (
    <article className="mx-auto w-full max-w-[52rem] px-8 py-6 text-[15px] text-fg-default select-text">
      <Streamdown components={components} mode="static" rehypePlugins={rehypePlugins(documentUrl)}>
        {source}
      </Streamdown>
    </article>
  );
}
