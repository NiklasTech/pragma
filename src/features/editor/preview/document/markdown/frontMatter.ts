import { parse } from "yaml";

import type { HastNode } from "./hast";

const BLOCK = /^---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;

type YamlMap = Record<string, unknown>;

export interface SplitDocument {
  frontMatter: YamlMap | null;
  body: string;
  /** How many lines of the file stand above the body. */
  lineOffset: number;
}

function isMap(value: unknown): value is YamlMap {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readYaml(text: string): unknown {
  try {
    // Dates stay as they are written instead of turning into timestamps.
    return parse(text, { schema: "core" });
  } catch {
    return null;
  }
}

/** Splits YAML front matter off the top of a Markdown file; anything else stays in the body. */
export function splitFrontMatter(source: string): SplitDocument {
  const match = BLOCK.exec(source);
  const frontMatter = match ? readYaml(match[1]) : null;
  if (!match || !isMap(frontMatter)) return { frontMatter: null, body: source, lineOffset: 0 };
  return {
    frontMatter,
    body: source.slice(match[0].length),
    lineOffset: match[0].split("\n").length - 1,
  };
}

function element(tagName: string, children: HastNode[]): HastNode {
  return { type: "element", tagName, properties: {}, children };
}

function cells(values: unknown[]): HastNode {
  return element("tbody", [
    element(
      "tr",
      values.map((value) => element("td", [element("div", [valueNode(value)])])),
    ),
  ]);
}

function valueNode(value: unknown): HastNode {
  if (Array.isArray(value)) return element("table", [cells(value)]);
  if (isMap(value)) {
    const names = Object.keys(value).map((name) => element("th", [{ type: "text", value: name }]));
    return element("table", [
      element("thead", [element("tr", names)]),
      cells(Object.values(value)),
    ]);
  }
  return { type: "text", value: value === null ? "" : `${value as string | number | boolean}` };
}

/** Puts the front matter above the document as GitHub does: a row per key, the rest nested. */
export function rehypeFrontMatter({ frontMatter }: { frontMatter: YamlMap | null }) {
  return (tree: HastNode) => {
    if (!frontMatter) return;
    const rows = Object.entries(frontMatter).map(([name, value]) =>
      element("tr", [
        element("th", [{ type: "text", value: name }]),
        element("td", [valueNode(value)]),
      ]),
    );
    tree.children = [element("table", [element("tbody", rows)]), ...(tree.children ?? [])];
  };
}
