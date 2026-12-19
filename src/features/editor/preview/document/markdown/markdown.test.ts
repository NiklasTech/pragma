import { describe, expect, it } from "vite-plus/test";

import { rehypeGithubAlerts } from "./alerts";
import { hasMermaid, mathFencesToBlocks, mayHaveMath } from "./extensions";
import { rehypeEmoji } from "./emoji";
import { rehypeFrontMatter, splitFrontMatter } from "./frontMatter";
import { githubClass } from "./githubHighlight";
import { textOf, type HastNode } from "./hast";
import { findInTexts } from "./findText";
import { pageHtml } from "./exportPage";
import { rehypeHeadingAnchors, slugify } from "./headingIds";
import { lineForTop, rehypeSourceLines, topForLine } from "./sourceLines";

const text = (value: string): HastNode => ({ type: "text", value });
const el = (tagName: string, children: HastNode[] = []): HastNode => ({
  type: "element",
  tagName,
  properties: {},
  children,
});

describe("splitFrontMatter", () => {
  it("reads keys, quoted values and lists and returns the rest", () => {
    const source = '---\ntitle: "Hello"\ntags:\n  - one\n  - two\ndraft: false\n---\n# Body\n';
    const { frontMatter, body, lineOffset } = splitFrontMatter(source);
    expect(frontMatter).toEqual({ title: "Hello", tags: ["one", "two"], draft: false });
    expect(body).toBe("# Body\n");
    expect(lineOffset).toBe(7);
  });

  it("leaves text alone that is no YAML map", () => {
    const source = "---\njust text\n---\nbody";
    expect(splitFrontMatter(source).body).toBe(source);
  });

  it("leaves a document without front matter alone, also a rule further down", () => {
    const source = "# Title\n\n---\n\ntext";
    expect(splitFrontMatter(source)).toEqual({
      frontMatter: null,
      body: source,
      lineOffset: 0,
    });
  });
});

describe("math and Mermaid detection", () => {
  it("turns math fences into $$ blocks", () => {
    expect(mathFencesToBlocks("a\n```math\nx^2\n```\nb")).toBe("a\n$$\nx^2\n$$\nb");
  });

  it("notices math and Mermaid only where they are written", () => {
    expect(mayHaveMath("Euler: $e^{i\\pi}+1=0$")).toBe(true);
    expect(mayHaveMath("$$\nx\n$$")).toBe(true);
    expect(mayHaveMath("costs 5 dollars")).toBe(false);
    expect(hasMermaid("```mermaid\ngraph TD\n```")).toBe(true);
    expect(hasMermaid("```ts\nconst mermaid = 1\n```")).toBe(false);
  });
});

describe("rehypeGithubAlerts", () => {
  it("gives the quote GitHub's alert markup and takes the marker line out", () => {
    const quote = el("blockquote", [el("p", [text("[!WARNING]\nMind the gap.")])]);
    rehypeGithubAlerts()(el("root", [quote]));
    expect(quote.tagName).toBe("div");
    expect(quote.properties?.className).toEqual(["markdown-alert", "markdown-alert-warning"]);
    expect(quote.children?.[0].children?.[1].value).toBe("Warning");
    expect(quote.children?.[1].children?.[0].value).toBe("Mind the gap.");
  });

  it("drops a paragraph that only held the marker", () => {
    const quote = el("blockquote", [el("p", [text("[!NOTE]")]), el("p", [text("Body")])]);
    rehypeGithubAlerts()(el("root", [quote]));
    expect(quote.children?.map((child) => textOf(child))).toEqual(["Note", "Body"]);
  });

  it("leaves ordinary quotes alone", () => {
    const quote = el("blockquote", [el("p", [text("Just a quote [!NOTE]")])]);
    rehypeGithubAlerts()(el("root", [quote]));
    expect(quote.tagName).toBe("blockquote");
  });
});

describe("heading ids", () => {
  it("slugs like GitHub", () => {
    expect(slugify("Getting Started!")).toBe("getting-started");
    expect(slugify("API: `run()` v2.0")).toBe("api-run-v20");
    expect(slugify("Über uns")).toBe("über-uns");
  });

  it("numbers repeated headings", () => {
    const first = el("h2", [text("Setup")]);
    const second = el("h2", [text("Setup")]);
    rehypeHeadingAnchors()(el("root", [first, el("p"), second]));
    expect(first.properties?.id).toBe("setup");
    expect(second.properties?.id).toBe("setup-1");
  });
});

describe("source lines", () => {
  const marks = [
    { line: 1, top: 0 },
    { line: 5, top: 100 },
    { line: 9, top: 500 },
  ];

  it("names each block's line in the file, past the front matter", () => {
    const tree = el("root", [{ ...el("p", [text("x")]), position: { start: { line: 3 } } }]);
    rehypeSourceLines({ offset: 4 })(tree);
    expect(tree.children?.[0]).toMatchObject({ tagName: "p", properties: { dataLine: "7" } });
  });

  it("maps lines to heights and back", () => {
    expect(topForLine(marks, 3)).toBe(50);
    expect(topForLine(marks, 7)).toBe(300);
    expect(topForLine(marks, 99)).toBe(500);
    expect(lineForTop(marks, 300)).toBe(7);
    expect(lineForTop(marks, 900)).toBe(9);
    expect(topForLine([], 3)).toBe(0);
    expect(lineForTop([], 3)).toBe(1);
  });
});

describe("findInTexts", () => {
  it("finds a phrase that formatting splits into several nodes", () => {
    expect(findInTexts(["Some ", "bold", " text"], "e BOLD t")).toEqual([
      { startNode: 0, startOffset: 3, endNode: 2, endOffset: 2 },
    ]);
  });

  it("keeps a match at a node's end inside that node and takes the query literally", () => {
    expect(findInTexts(["a.b", "a+b"], "a.b")).toEqual([
      { startNode: 0, startOffset: 0, endNode: 0, endOffset: 3 },
    ]);
    expect(findInTexts(["a/b-c"], "/b-c")).toHaveLength(1);
    expect(findInTexts(["abc"], "")).toEqual([]);
  });
});

describe("pageHtml", () => {
  it("escapes the title and prints only when asked", () => {
    const page = pageHtml("<a> & b", "<p>Body</p>", "", false);
    expect(page).toContain("<title>&lt;a&gt; &amp; b</title>");
    expect(page).not.toContain("<script>");
    expect(pageHtml("t", "", "", true)).toContain("print()");
  });
});

describe("rehypeEmoji", () => {
  it("replaces known shortcodes outside code", () => {
    const tree = el("root", [
      el("p", [text("Go :rocket: at 10:30:15 :nope:"), el("code", [text(":rocket:")])]),
    ]);
    rehypeEmoji({ emoji: { rocket: "R" } })(tree);
    expect(textOf(tree)).toBe("Go R at 10:30:15 :nope::rocket:");
  });
});

describe("rehypeFrontMatter", () => {
  it("puts a row per key above the document and nests lists", () => {
    const tree = el("root", [el("h1", [text("Title")])]);
    const { frontMatter } = splitFrontMatter("---\na: 2026-01-02\nb: [x, y]\nc: {d: 1}\n---\n");
    rehypeFrontMatter({ frontMatter })(tree);
    expect(tree.children?.map((child) => child.tagName)).toEqual(["table", "h1"]);
    const rows = tree.children?.[0].children?.[0].children ?? [];
    expect(rows.map((item) => textOf(item))).toEqual(["a2026-01-02", "bxy", "cd1"]);
    expect(rows[1].children?.[1].children?.[0].tagName).toBe("table");
  });
});

describe("githubClass", () => {
  it("keeps GitHub's classes and reads capitalized names as classes and constants", () => {
    expect(githubClass("pl-k", "ts", "const")).toBe("pl-k");
    expect(githubClass("pl-s1", "ts", "Map")).toBe("pl-v");
    expect(githubClass("pl-s1", "python", "MAX_SIZE")).toBe("pl-c1");
    expect(githubClass("pl-s1", "go", "Map")).toBe("pl-s1");
    expect(githubClass("pl-kos defined-key", "ts", "load", "(")).toBe("pl-en");
    expect(githubClass("pl-kos defined-key", "ts", "total", ":")).toBe("pl-kos");
  });

  it("maps legacy parsers for shell, YAML and the rest", () => {
    expect(githubClass("tok-name", "bash", "echo")).toBe("pl-c1");
    expect(githubClass("tok-name", "bash", "npm")).toBe("");
    expect(githubClass("", "bash", "&&")).toBe("pl-k");
    expect(githubClass("tok-atom", "yaml", "name")).toBe("pl-ent");
    expect(githubClass("", "yaml", "ubuntu-latest")).toBe("pl-s");
    expect(githubClass("tok-comment", "ruby", "# x")).toBe("pl-c");
  });
});
