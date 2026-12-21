import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";

import { describe, expect, it } from "vite-plus/test";

const SRC = join(process.cwd(), "src");

/** Capitals in something other than a heading: avatars, a badge and the language of a code block. */
const ALLOWED = [
  "features/ai/components/ChatCodeBlock.tsx",
  "features/sidebar/components/git-graph/CommitRow.tsx",
  "features/sidebar/components/git-graph/CompactCommitRow.tsx",
  "features/sidebar/components/git-status/BranchHeader.tsx",
];

describe("section headings", () => {
  it("share the section-label class instead of their own capitals", () => {
    const offenders = readdirSync(SRC, { recursive: true, encoding: "utf8" })
      .map((file) => file.split(sep).join("/"))
      .filter((file) => file.endsWith(".tsx") && !file.includes(".test."))
      .filter((file) => /(?<![\w-])uppercase(?![\w-])/.test(readFileSync(join(SRC, file), "utf8")));

    expect(new Set(offenders)).toEqual(new Set(ALLOWED));
  });
});
