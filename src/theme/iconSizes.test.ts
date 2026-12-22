import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vite-plus/test";

const SRC = join(process.cwd(), "src");

const SIZE_PROP = /\bsize=\{([^}]*)\}|\bsize = (\d+)|ICON_SIZE = \{([^}]*)\}|\bICON = (\d+)/g;

describe("icon sizes", () => {
  // An icon size without a rule in globals.css ignores the UI scale.
  it("all have a rule that follows the UI scale", () => {
    const css = readFileSync(join(SRC, "globals.css"), "utf8");
    const scaled = new Set(
      [...css.matchAll(/\[height="(\d+)"\] \{\s*width: calc\(\1px \* var\(--ui-scale/g)].map(
        ([, size]) => size,
      ),
    );
    const missing = readdirSync(SRC, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".tsx") && !file.includes(".test."))
      .flatMap((file) =>
        [...readFileSync(join(SRC, file), "utf8").matchAll(SIZE_PROP)]
          .flatMap(
            (match) =>
              match
                .slice(1)
                .join(" ")
                .match(/\b\d+\b/g) ?? [],
          )
          .filter((size) => !scaled.has(size))
          .map((size) => `${file}: ${size}`),
      );

    expect(scaled.size).toBeGreaterThan(0);
    expect(missing).toEqual([]);
  });
});
