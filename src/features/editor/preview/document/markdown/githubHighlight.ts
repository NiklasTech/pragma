import { tagHighlighter, tags as t, type Highlighter } from "@lezer/highlight";

/**
 * GitHub's highlighting classes (`pl-*`), which its stylesheet colors, for Pragma's parsers.
 * The differences per language follow what GitHub's own renderer returns for the same code.
 */
type Family = "script" | "python" | "rust" | "go" | "data" | "css" | "markup" | "other";

const FAMILIES: Record<string, Family> = {
  js: "script",
  mjs: "script",
  cjs: "script",
  javascript: "script",
  jsx: "script",
  ts: "script",
  typescript: "script",
  tsx: "script",
  py: "python",
  python: "python",
  rs: "rust",
  rust: "rust",
  go: "go",
  json: "data",
  jsonc: "data",
  yaml: "data",
  yml: "data",
  toml: "data",
  css: "css",
  html: "markup",
  htm: "markup",
};

const SHELLS = new Set(["sh", "bash", "zsh", "shell"]);
const SHELL_BUILTINS =
  /^(?:alias|cd|echo|eval|exec|exit|kill|printf|pwd|read|set|source|test|trap|type|unset|wait)$/;
const SHELL_OPERATORS = /^(?:;+|&&?|\|\|?|>>?|<<?)$/;
const SHELL_KEYWORDS = /^(?:if|then|else|elif|fi|for|while|do|done|case|esac|in|function|export)$/;

function familyOf(lang: string): Family {
  return FAMILIES[lang.toLowerCase()] ?? "other";
}

/** GitHub's class for pieces without a color; an empty class would fall back to a wider tag. */
const PLAIN = "pl-kos";
/** Keys and methods share a tag; the piece after them tells which one it is. */
const DEFINED_KEY = "pl-kos defined-key";

function buildHighlighter(family: Family): Highlighter {
  const script = family === "script";
  const css = family === "css";
  return tagHighlighter([
    { tag: t.comment, class: "pl-c" },
    { tag: [t.string, t.character, t.attributeValue, t.regexp], class: "pl-s" },
    { tag: [t.keyword, t.modifier], class: "pl-k" },
    { tag: [t.number, t.bool, t.null, t.literal], class: "pl-c1" },
    { tag: t.atom, class: css ? PLAIN : "pl-c1" },
    { tag: t.unit, class: css ? PLAIN : "pl-c1" },
    { tag: t.color, class: css ? "pl-pds" : "pl-c1" },
    { tag: t.operator, class: family === "markup" ? PLAIN : "pl-c1" },
    {
      tag: t.definitionOperator,
      class: family === "rust" || family === "markup" ? PLAIN : "pl-c1",
    },
    { tag: t.derefOperator, class: PLAIN },
    { tag: [t.function(t.punctuation), t.angleBracket], class: script ? "pl-c1" : PLAIN },
    { tag: t.constant(t.variableName), class: "pl-c1" },
    { tag: [t.function(t.variableName), t.function(t.propertyName)], class: "pl-en" },
    { tag: [t.function(t.definition(t.variableName)), t.macroName], class: "pl-en" },
    { tag: t.function(t.definition(t.propertyName)), class: "pl-en" },
    { tag: t.definition(t.className), class: family === "python" ? "pl-v" : "pl-smi" },
    { tag: t.className, class: css ? "pl-c1" : "pl-smi" },
    { tag: [t.typeName, t.namespace, t.self], class: "pl-smi" },
    { tag: t.variableName, class: "pl-s1" },
    { tag: t.propertyName, class: family === "data" ? "pl-ent" : "pl-c1" },
    { tag: t.definition(t.propertyName), class: family === "data" ? "pl-ent" : DEFINED_KEY },
    { tag: t.tagName, class: "pl-ent" },
    { tag: t.attributeName, class: "pl-c1" },
    { tag: t.heading, class: "pl-mh" },
    { tag: t.strong, class: "pl-mb" },
    { tag: t.emphasis, class: "pl-mi" },
    { tag: t.inserted, class: "pl-mi1" },
    { tag: t.deleted, class: "pl-md" },
    { tag: t.meta, class: family === "python" ? "pl-en" : "pl-k" },
  ]);
}

const highlighters = new Map<Family, Highlighter>();

export function githubHighlighter(lang: string): Highlighter {
  const family = familyOf(lang);
  const known = highlighters.get(family);
  if (known) return known;
  const highlighter = buildHighlighter(family);
  highlighters.set(family, highlighter);
  return highlighter;
}

const STREAM_CLASSES: Array<[string, string]> = [
  ["tok-comment", "pl-c"],
  ["tok-string", "pl-s"],
  ["tok-keyword", "pl-k"],
  ["tok-definition", "pl-en"],
  ["tok-number", "pl-c1"],
  ["tok-atom", "pl-c1"],
  ["tok-name", "pl-c1"],
  ["tok-operator", "pl-k"],
  ["tok-tagName", "pl-ent"],
  ["tok-attributeName", "pl-c1"],
  ["tok-propertyName", "pl-c1"],
  ["tok-typeName", "pl-smi"],
  ["tok-variableName", "pl-smi"],
  ["tok-meta", "pl-k"],
  ["tok-inserted", "pl-mi1"],
  ["tok-deleted", "pl-md"],
  ["tok-positive", "pl-mi1"],
  ["tok-negative", "pl-md"],
];

function shellClass(classes: string[], text: string): string {
  if (classes.includes("tok-comment")) return "pl-c";
  if (classes.includes("tok-string")) return "pl-s";
  if (text.startsWith("$")) return "pl-smi";
  const word = text.trim();
  if (SHELL_KEYWORDS.test(word) || SHELL_OPERATORS.test(word)) return "pl-k";
  return SHELL_BUILTINS.test(word) ? "pl-c1" : "";
}

function dataClass(classes: string[], text: string): string {
  if (classes.includes("tok-comment")) return "pl-c";
  if (classes.includes("tok-atom") || classes.includes("tok-propertyName")) {
    return /^\s*:/.test(text) ? "" : "pl-ent";
  }
  if (classes.includes("tok-number") || classes.includes("tok-keyword")) return "pl-c1";
  if (classes.includes("tok-meta")) return "";
  return /\w/.test(text) ? "pl-s" : "";
}

/** The `pl-*` class for a highlighted piece, whichever kind of parser it came from. */
export function githubClass(cls: string, lang: string, text: string, next = ""): string {
  const key = lang.toLowerCase();
  const classes = cls.split(" ");
  const legacy = cls === "" || classes[0].startsWith("tok-");
  if (legacy && SHELLS.has(key)) return shellClass(classes, text);
  if (legacy && familyOf(key) === "data" && !key.startsWith("json"))
    return dataClass(classes, text);
  if (legacy) return STREAM_CLASSES.find(([name]) => classes.includes(name))?.[1] ?? "";

  if (cls === DEFINED_KEY) return next.startsWith("(") ? "pl-en" : PLAIN;
  const found = classes[0];
  const family = familyOf(key);
  if ((found === "pl-s1" || found === "pl-en") && (family === "script" || family === "python")) {
    // GitHub reads capitalized names as classes and all caps as constants.
    if (/^[A-Z][A-Z0-9_]+$/.test(text)) return "pl-c1";
    if (/^[A-Z]/.test(text)) return "pl-v";
  }
  if (family === "rust" && /^(?:Some|None|Ok|Err)$/.test(text)) return "pl-v";
  return found;
}
