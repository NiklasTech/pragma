import { describe, expect, it } from "vite-plus/test";

import { readSubagentData, SubagentTracker } from "./subagentTracker";

describe("SubagentTracker", () => {
  it("collects a subagent's task, tools, answer and state", () => {
    const tracker = new SubagentTracker();
    tracker.report({ id: "c1", title: "Explore", state: "running" });
    tracker.report({ id: "c1", prompt: "Find the config loader" });
    tracker.report({
      id: "c1",
      update: {
        tool_calls: [{ id: "t1", type: "function", function: { name: "Read", arguments: "{}" } }],
        tool_details: [{ tool_call_id: "t1", title: "Read src/config.ts" }],
      },
    });
    tracker.report({
      id: "c1",
      update: { tool_results: [{ tool_call_id: "t1", output: "…", is_error: false }] },
    });
    tracker.report({ id: "c1", update: { text: "It lives in " } });
    tracker.report({ id: "c1", update: { text: "src/config.ts." } });
    const done = tracker.report({ id: "c1", state: "idle", stop_reason: "end_turn" });

    expect(done).toEqual({
      id: "c1",
      title: "Explore",
      description: undefined,
      prompt: "Find the config loader",
      status: "done",
      text: "It lives in src/config.ts.",
      tools: [{ id: "t1", title: "Read src/config.ts", status: "done" }],
    });
  });

  it("maps the ACP work states and keeps the last one for an unknown state", () => {
    const tracker = new SubagentTracker();
    expect(tracker.report({ id: "c", state: "requires_action" }).status).toBe("waiting");
    expect(tracker.report({ id: "c", state: "unknown" }).status).toBe("waiting");
    expect(tracker.report({ id: "c", state: "idle", stop_reason: "cancelled" }).status).toBe(
      "cancelled",
    );
    expect(tracker.report({ id: "c", state: "failed" }).status).toBe("failed");
  });
});

describe("readSubagentData", () => {
  it("reads stored subagent data and rejects anything else", () => {
    const data = { id: "c", status: "done", text: "", tools: [] };
    expect(readSubagentData(data)).toEqual(data);
    expect(readSubagentData({ ...data, status: "weird" })).toBeNull();
    expect(readSubagentData("c")).toBeNull();
  });
});
