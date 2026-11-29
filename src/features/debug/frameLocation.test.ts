import { describe, expect, it } from "vite-plus/test";
import { frameLocation } from "./frameLocation";

describe("frameLocation", () => {
  const frame = { id: 0, name: "add", line: 2, column: 1 };

  it("shows only the file name of a source named by its path", () => {
    expect(frameLocation({ ...frame, source: { name: "/tmp/project/main.js" } })).toBe("main.js:2");
    expect(frameLocation({ ...frame, source: { name: "C:\\project\\main.js" } })).toBe("main.js:2");
  });

  it("keeps a plain source name and falls back to the path", () => {
    expect(frameLocation({ ...frame, source: { name: "main.py" } })).toBe("main.py:2");
    expect(frameLocation({ ...frame, source: { path: "/tmp/app.go" } })).toBe("app.go:2");
  });

  it("marks a frame without a source", () => {
    expect(frameLocation(frame)).toBe("unknown:2");
  });
});
