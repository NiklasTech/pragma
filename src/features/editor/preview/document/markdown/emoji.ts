import type { HastNode } from "./hast";

const SHORTCODE = /:([a-z0-9_+-]+):/gi;
const VERBATIM = new Set(["code", "pre", "math", "svg"]);

export function hasShortcodes(body: string): boolean {
  return /:[a-z0-9_+-]+:/i.test(body);
}

/** Replaces `:rocket:` with the emoji, as GitHub does, but not inside code. */
export function rehypeEmoji({ emoji }: { emoji: Record<string, string> | null }) {
  const replace = (node: HastNode) => {
    if (node.type === "text" && node.value?.includes(":")) {
      node.value = node.value.replace(
        SHORTCODE,
        (shortcode, name: string) => emoji?.[name.toLowerCase()] ?? shortcode,
      );
    }
    if (VERBATIM.has(node.tagName ?? "")) return;
    node.children?.forEach(replace);
  };
  return (tree: HastNode) => {
    if (emoji) replace(tree);
  };
}
