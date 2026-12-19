import type { PresetNode, PresetPane } from "./layoutPresets";
import { MAX_PANES } from "./operations";

const FILE_VERSION = 1;
const MAX_TEXT = 2000;
const MAX_DEPTH = MAX_PANES;

export interface TemplateFile {
  name: string;
  layout: PresetNode;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.length > MAX_TEXT)
    throw new Error(`"${field}" must be text`);
  return value.trim() ? value : undefined;
}

/** A path inside the repository; a file from a repository must not reach outside of it. */
function projectPath(value: unknown): string {
  const path = text(value, "path") ?? "";
  if (/^([\\/]|[a-z]:)/i.test(path) || path.split(/[\\/]/).includes("..")) {
    throw new Error(`"path" must stay inside the project: ${path}`);
  }
  return path;
}

function parsePane(value: Record<string, unknown>): PresetPane {
  const name = text(value.name, "name");
  switch (value.start) {
    case "empty":
      return { type: "pane", start: "empty" };
    case "shell": {
      const command = text(value.command, "command");
      if (command && /[\r\n]/.test(command)) throw new Error('"command" must be one line');
      return { type: "pane", start: "shell", ...(name && { name }), ...(command && { command }) };
    }
    case "cli": {
      const cliProviderId = text(value.cli, "cli");
      if (!cliProviderId) throw new Error('A pane with "start": "cli" needs "cli"');
      const chat = value.view === "chat" ? { view: "chat" as const } : {};
      return { type: "pane", start: "cli", cliProviderId, ...(name && { name }), ...chat };
    }
    case "live":
    case "preview":
      return { type: "pane", start: value.start, path: projectPath(value.path) };
    case "browser": {
      const url = text(value.url, "url");
      if (!url || !/^https?:\/\//i.test(url))
        throw new Error('"url" must be an http or https address');
      return { type: "pane", start: "browser", url };
    }
    default:
      throw new Error(`Unknown "start": ${JSON.stringify(value.start)}`);
  }
}

function parseNode(value: unknown, count: { panes: number }, depth: number): PresetNode {
  if (!isRecord(value) || depth > MAX_DEPTH) throw new Error("The layout is not valid");
  if (!("children" in value)) {
    count.panes += 1;
    if (count.panes > MAX_PANES) throw new Error(`A layout has at most ${MAX_PANES} panes`);
    return parsePane(value);
  }
  const { direction, children, sizes } = value;
  if (direction !== "horizontal" && direction !== "vertical") {
    throw new Error('"direction" must be "horizontal" or "vertical"');
  }
  if (!Array.isArray(children) || children.length < 2) {
    throw new Error("A split needs at least two children");
  }
  const given =
    Array.isArray(sizes) &&
    sizes.length === children.length &&
    sizes.every((size): size is number => typeof size === "number" && size > 0);
  const shares: number[] = given ? sizes : children.map(() => 1);
  const total = shares.reduce((sum, size) => sum + size, 0);
  return {
    type: "split",
    direction,
    sizes: shares.map((size) => (size / total) * 100),
    children: children.map((child) => parseNode(child, count, depth + 1)),
  };
}

/** Reads `.pragma/layouts/<name>.json`; throws with a sentence that says what is wrong. */
export function parseTemplateFile(content: string): TemplateFile {
  let data: unknown;
  try {
    data = JSON.parse(content);
  } catch {
    throw new Error("The file is not valid JSON");
  }
  if (!isRecord(data)) throw new Error("The file must hold an object");
  if (data.version !== FILE_VERSION) throw new Error(`"version" must be ${FILE_VERSION}`);
  const name = text(data.name, "name");
  if (!name) throw new Error('"name" is missing');
  return { name, layout: parseNode(data.layout, { panes: 0 }, 0) };
}

function writeNode(node: PresetNode): Record<string, unknown> {
  if (node.type === "split") {
    return {
      direction: node.direction,
      sizes: node.sizes.map((size) => Math.round(size * 10) / 10),
      children: node.children.map(writeNode),
    };
  }
  switch (node.start) {
    case "shell":
      return { start: "shell", name: node.name, command: node.command };
    case "cli":
      return { start: "cli", cli: node.cliProviderId, name: node.name, view: node.view };
    case "live":
    case "preview":
      return { start: node.start, path: node.path };
    case "browser":
      return { start: "browser", url: node.url };
    case "empty":
      return { start: "empty" };
  }
}

/** The file others get: without accounts and other repositories, which exist on one machine only. */
export function serializeTemplateFile({ name, layout }: TemplateFile): string {
  const file = { version: FILE_VERSION, name: name.trim(), layout: writeNode(layout) };
  return `${JSON.stringify(file, null, 2)}\n`;
}

/** Whether saving for the project loses something this machine's layout has. */
export function losesInProject(layout: PresetNode): boolean {
  if (layout.type === "split") return layout.children.some(losesInProject);
  return (
    ("rootPath" in layout && layout.rootPath !== undefined) ||
    (layout.start === "cli" && layout.cliAccountDir !== undefined)
  );
}

export function templateFileName(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `${slug || "layout"}.json`;
}
