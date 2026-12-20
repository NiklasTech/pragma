import { resolvePreviewUrl } from "../previewUrl";
import { visitElements, type HastNode } from "./hast";

const COLOR_SCHEME = /^\s*\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)\s*$/i;

/** Resolves each address of a `srcset`, such as `a.png 1x, b.png 2x`. */
export function resolveSourceSet(value: string, documentUrl: string | null): string {
  return value
    .split(/,\s+|,$/)
    .map((candidate) => candidate.trim())
    .filter(Boolean)
    .map((candidate) => {
      const [address, ...descriptor] = candidate.split(/\s+/);
      return [resolvePreviewUrl(address, documentUrl), ...descriptor].join(" ");
    })
    .join(", ");
}

/**
 * Makes the sources of `<picture>` load, and picks the one for the preview's own mode: as on
 * GitHub, that is the chosen theme, not what the system prefers.
 */
export function rehypePictures({
  documentUrl,
  mode,
}: {
  documentUrl: string | null;
  mode: "dark" | "light";
}) {
  return (tree: HastNode) => {
    visitElements(tree, ({ tagName, properties: props }) => {
      if (!props || (tagName !== "source" && tagName !== "img")) return;
      const set = Array.isArray(props.srcSet) ? props.srcSet.join(", ") : props.srcSet;
      if (typeof set === "string") props.srcSet = resolveSourceSet(set, documentUrl);
      const scheme = typeof props.media === "string" ? COLOR_SCHEME.exec(props.media)?.[1] : null;
      if (scheme) props.media = scheme.toLowerCase() === mode ? "all" : "not all";
    });
  };
}
