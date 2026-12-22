import { describe, expect, it } from "vite-plus/test";

import type { FileTab } from "@/shared/stores/editor";
import { collectPragmaDiagnostics } from "./useDiagnostics";

function file(name: string, content: string): FileTab {
  return {
    id: `/w/${name}`,
    kind: "file",
    path: `/w/${name}`,
    name,
    content,
    originalContent: content,
    isModified: false,
  };
}

const messages = (name: string, content: string) =>
  collectPragmaDiagnostics([file(name, content)]).map((problem) => problem.message);

describe("collectPragmaDiagnostics", () => {
  const long = "x".repeat(121);

  it("reports long lines in code", () => {
    expect(messages("a.ts", long)).toEqual(["Line exceeds 120 characters"]);
  });

  it("leaves long paragraphs in Markdown and plain text alone", () => {
    expect(messages("README.md", long)).toEqual([]);
    expect(messages("notes.txt", long)).toEqual([]);
  });

  it("still reports TODO and FIXME in Markdown", () => {
    expect(messages("README.md", "TODO: write\nFIXME: typo")).toEqual([
      "TODO: write",
      "FIXME: typo",
    ]);
  });
});
