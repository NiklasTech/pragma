import { readdirSync, readFileSync } from "node:fs";
import { join, posix, relative, sep } from "node:path";

import { describe, expect, it } from "vite-plus/test";

const SRC = join(process.cwd(), "src");

/** The layers each layer must not import: app -> shell -> features -> shared and theme. */
const FORBIDDEN: Record<string, readonly string[]> = {
  shared: ["features", "shell", "app"],
  theme: ["features", "shell", "app"],
  features: ["shell", "app"],
  shell: ["app"],
  app: [],
};

/** Files that still import upward; each needs a reason. */
const ALLOWED: Record<string, string> = {};

const SPECIFIER = /(?:\bfrom\s+|\bimport\s+|\bimport\(\s*|\.mock\(\s*)["']([^"']+)["']/g;

function sourceFiles(): string[] {
  return readdirSync(SRC, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file))
    .map((file) => relative(SRC, join(SRC, file)).split(sep).join("/"));
}

/** The path below `src/` that an import points at; null for a package. */
function targetOf(file: string, specifier: string): string | null {
  if (specifier.startsWith("@/")) return specifier.slice(2);
  if (!specifier.startsWith(".")) return null;
  return posix.join(posix.dirname(file), specifier);
}

function upwardImports(file: string): string[] {
  const forbidden = FORBIDDEN[file.split("/")[0]] ?? [];
  return [...readFileSync(join(SRC, file), "utf8").matchAll(SPECIFIER)]
    .map((match) => targetOf(file, match[1]))
    .filter((target) => target !== null)
    .filter((target) => forbidden.includes(target.split("/")[0]))
    .map((target) => `${file} -> ${target}`);
}

describe("layers", () => {
  it("import only from the layers below them", () => {
    const offenders = sourceFiles()
      .filter((file) => !(file in ALLOWED))
      .flatMap(upwardImports);

    expect(offenders).toEqual([]);
  });

  it("are the only folders in src", () => {
    const folders = readdirSync(SRC, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);

    expect(folders.sort()).toEqual(Object.keys(FORBIDDEN).sort());
  });

  it("allows only files that still need the exception", () => {
    const stale = Object.keys(ALLOWED).filter((file) => upwardImports(file).length === 0);

    expect(stale).toEqual([]);
  });
});
