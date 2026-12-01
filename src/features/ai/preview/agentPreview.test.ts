import { describe, expect, it } from "vite-plus/test";
import { agentPreviewTarget } from "./agentPreview";

const sessions = [
  { sessionId: "a", cwd: "/p", working: false },
  { sessionId: "b", cwd: "/wt/feature", working: true },
  { sessionId: "c", cwd: "/p", working: true },
];

describe("agentPreviewTarget", () => {
  it("picks the last Markdown or HTML file a working agent wrote", () => {
    expect(
      agentPreviewTarget(["/p/README.md", "/p/src/app.ts", "/p/site/index.html"], sessions),
    ).toEqual({ sessionId: "c", path: "/p/site/index.html" });
    expect(agentPreviewTarget(["/wt/feature/docs/guide.md"], sessions)).toEqual({
      sessionId: "b",
      path: "/wt/feature/docs/guide.md",
    });
  });

  it("ignores other files, build output and idle agents", () => {
    expect(agentPreviewTarget(["/p/src/app.ts"], sessions)).toBeNull();
    expect(
      agentPreviewTarget(["/p/node_modules/x/README.md", "/p/dist/index.html"], sessions),
    ).toBeNull();
    expect(agentPreviewTarget(["/elsewhere/a.md"], sessions)).toBeNull();
    expect(
      agentPreviewTarget(["/p/a.md"], [{ sessionId: "a", cwd: "/p", working: false }]),
    ).toBeNull();
  });
});
