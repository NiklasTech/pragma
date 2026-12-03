import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { CONTINUE_PROMPT } from "./actions";
import { composeBrief, type BriefSource } from "./brief";

const source: BriefSource = {
  from: "Claude Code",
  to: "Codex",
  summary: {
    goal: "Add a CSV export to billing",
    requests: ["Also add a PDF\nexport", CONTINUE_PROMPT],
    lastWords: "CSV works, PDF is next.",
  },
  changedFiles: ["src/billing/export.ts", "src/billing/csv.ts"],
  branch: "feat/billing-export",
};

describe("composeBrief", () => {
  it("names the goal, later requests, changed files and where the agent stopped", () => {
    expect(composeBrief(source)).toBe(
      [
        "You take over a task from Claude Code, which stopped at its usage limit. You work in the same folder on the branch feat/billing-export.",
        "Goal:\nAdd a CSV export to billing",
        "Asked for later:\n- Also add a PDF export",
        "Changed so far:\n- src/billing/export.ts\n- src/billing/csv.ts",
        "Where Claude Code stopped:\nCSV works, PDF is next.",
        "Check the changed files to see what is done, then finish what is still open. Codex carries on from here, Claude Code does not come back.",
      ].join("\n\n"),
    );
  });

  it("says when nothing changed and leaves out what the transcript did not have", () => {
    const brief = composeBrief({
      ...source,
      summary: { goal: null, requests: [], lastWords: null },
      changedFiles: [],
      branch: null,
    });
    expect(brief).toContain("You work in the same folder.");
    expect(brief).toContain("No files are changed yet.");
    expect(brief).not.toContain("Goal:");
    expect(brief).not.toContain("Asked for later:");
    expect(brief).not.toContain("stopped:\n");
  });

  it("lists at most 40 files", () => {
    const files = Array.from({ length: 45 }, (_, index) => `file${index}.ts`);
    const brief = composeBrief({ ...source, changedFiles: files });
    expect(brief).toContain("- file39.ts\n- and 5 more");
    expect(brief).not.toContain("file40.ts");
  });
});
