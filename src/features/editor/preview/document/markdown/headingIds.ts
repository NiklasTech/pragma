import { textOf, visitElements, type HastNode } from "./hast";

const HEADING = /^h[1-6]$/;

/** GitHub's anchor for a heading: lower case, punctuation dropped, spaces as hyphens. */
export function slugify(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

/** Gives every heading GitHub's id, numbering repeats (`intro`, `intro-1`), and its link icon. */
export function rehypeHeadingAnchors() {
  return (tree: HastNode) => {
    const seen = new Map<string, number>();
    visitElements(tree, (element) => {
      if (!element.tagName || !HEADING.test(element.tagName)) return;
      // The footnotes' heading is only there for screen readers.
      if (element.properties?.className?.toString().includes("sr-only")) return;
      const base = slugify(textOf(element)) || "section";
      const count = seen.get(base) ?? 0;
      seen.set(base, count + 1);
      const id = count ? `${base}-${count}` : base;
      element.properties = { ...element.properties, id };
      element.children = [
        {
          type: "element",
          tagName: "a",
          properties: { className: ["anchor"], href: `#${id}`, ariaLabel: "Link to this section" },
          children: [
            {
              type: "element",
              tagName: "span",
              properties: { className: ["octicon", "octicon-link"] },
              children: [],
            },
          ],
        },
        ...(element.children ?? []),
      ];
    });
  };
}
