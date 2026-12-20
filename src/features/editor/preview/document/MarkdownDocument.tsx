import { invoke } from "@tauri-apps/api/core";
import { memo, useMemo, type ComponentProps, type MouseEvent } from "react";
import { defaultRehypePlugins, Streamdown } from "streamdown";

import { useTheme } from "@/theme/ThemeProvider";

import { githubComponents } from "./githubComponents";
import { rehypeGithubAlerts } from "./markdown/alerts";
import { scrollToAnchor } from "./markdown/anchors";
import { rehypeEmoji } from "./markdown/emoji";
import { mathFencesToBlocks } from "./markdown/extensions";
import { rehypeFrontMatter, splitFrontMatter } from "./markdown/frontMatter";
import { visitElements, type HastNode } from "./markdown/hast";
import { rehypeHeadingAnchors } from "./markdown/headingIds";
import { rehypePictures } from "./markdown/pictures";
import { rehypeSourceLines } from "./markdown/sourceLines";
import { useGithubStyles } from "./markdown/useGithubStyles";
import { usePreviewPlugins } from "./markdown/usePreviewPlugins";
import { previewUrlToPath, resolvePreviewUrl } from "./previewUrl";

type RehypePlugins = NonNullable<ComponentProps<typeof Streamdown>["rehypePlugins"]>;

const { harden, ...sanitizers } = defaultRehypePlugins;

/**
 * Makes relative image and link addresses absolute against the document before Streamdown's
 * hardening runs, which blocks addresses it cannot resolve.
 */
function resolveRelativeUrls(documentUrl: string | null) {
  return () => (tree: HastNode) => {
    visitElements(tree, ({ tagName, properties: props }) => {
      if (!props) return;
      if (tagName === "img" && typeof props.src === "string") {
        props.src = resolvePreviewUrl(props.src, documentUrl);
      }
      if (tagName === "a" && typeof props.href === "string") {
        props.href = resolvePreviewUrl(props.href, documentUrl);
      }
    });
  };
}

/** GitHub's class on task list checkboxes, which puts them in the place of the bullet. */
function rehypeTaskLists() {
  return (tree: HastNode) => {
    visitElements(tree, ({ tagName, properties }) => {
      if (tagName === "input" && properties?.type === "checkbox") {
        properties.className = ["task-list-item-checkbox"];
      }
    });
  };
}

/**
 * A Markdown file rendered as a document. `documentUrl` is the file's local web address, so
 * relative images and links resolve like on a web page.
 */
export const MarkdownDocument = memo(function MarkdownDocument({
  source,
  path,
  documentUrl,
  onOpenFile,
}: {
  source: string;
  path: string;
  documentUrl: string | null;
  /** Follows a link to another file of the project, with the section it names. */
  onOpenFile: (path: string, anchor: string | null) => void;
}) {
  const { resolvedMode } = useTheme();
  useGithubStyles(resolvedMode);
  const { frontMatter, body, lineOffset } = useMemo(() => {
    const split = splitFrontMatter(source);
    return { ...split, body: mathFencesToBlocks(split.body) };
  }, [source]);
  const { plugins, emoji } = usePreviewPlugins(body);
  const rehypePlugins = useMemo<RehypePlugins>(
    () => [
      ...Object.values(sanitizers),
      resolveRelativeUrls(documentUrl),
      [rehypePictures, { documentUrl, mode: resolvedMode }],
      rehypeGithubAlerts,
      rehypeHeadingAnchors,
      rehypeTaskLists,
      [rehypeEmoji, { emoji }],
      harden,
      [rehypeSourceLines, { offset: lineOffset }],
      [rehypeFrontMatter, { frontMatter }],
    ],
    [documentUrl, emoji, frontMatter, lineOffset, resolvedMode],
  );
  const mermaid = useMemo(
    () => ({ config: { theme: resolvedMode === "dark" ? "dark" : "default" } as const }),
    [resolvedMode],
  );

  // The preview is no browser: web links open outside, the others stay in Pragma.
  const followLink = (event: MouseEvent<HTMLElement>) => {
    if (!(event.target instanceof Element)) return;
    const href = event.target.closest("a")?.getAttribute("href");
    if (!href) return;
    event.preventDefault();
    if (href.startsWith("#")) {
      scrollToAnchor(event.currentTarget, decodeURIComponent(href.slice(1)));
      return;
    }
    const file = previewUrlToPath(href, documentUrl, path);
    if (file) {
      const anchor = new URL(href).hash.slice(1);
      onOpenFile(file, anchor ? decodeURIComponent(anchor) : null);
    } else if (/^https?:/i.test(href)) {
      void invoke("open_external_url", { url: href });
    }
  };

  return (
    <article onClick={followLink} className="select-text">
      <Streamdown
        className="markdown-body space-y-0"
        components={githubComponents}
        mode="static"
        rehypePlugins={rehypePlugins}
        plugins={plugins}
        mermaid={mermaid}
      >
        {body}
      </Streamdown>
    </article>
  );
});
