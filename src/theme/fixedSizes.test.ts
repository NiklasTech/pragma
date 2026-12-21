import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vite-plus/test";

const SRC = join(process.cwd(), "src");

const FIXED_SIZE = /(?<![\w-])(?:text|rounded(?:-[a-z]{1,2})?)-\[[\d.]+(?:px|rem)\]/g;

describe("text sizes and corners", () => {
  // A fixed font size ignores the UI scale setting, so the text stays small while its control grows.
  it("come from the design tokens", () => {
    const offenders = readdirSync(SRC, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file) && !file.includes(".test."))
      .flatMap((file) =>
        (readFileSync(join(SRC, file), "utf8").match(FIXED_SIZE) ?? []).map(
          (found) => `${file}: ${found}`,
        ),
      );

    expect(offenders).toEqual([]);
  });
});
