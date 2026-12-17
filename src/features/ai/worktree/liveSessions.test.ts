import { describe, expect, it } from "vite-plus/test";

import type { ChatSession, WorkEnvironment } from "@/shared/stores/ai";

import { folderHasLiveSession } from "./liveSessions";

function session(id: string, environmentId?: string, archived = false): ChatSession {
  return {
    id,
    rootPath: "/repo",
    title: id,
    messages: [],
    createdAt: 0,
    updatedAt: 0,
    environmentId,
    archived,
  };
}

const environments: WorkEnvironment[] = [
  {
    id: "env-a",
    rootPath: "/repo",
    kind: "worktree",
    path: "/worktrees/a",
    branch: "feat/a",
    setupStatus: "ready",
    setupLog: "",
  },
];

describe("folderHasLiveSession", () => {
  it("finds a running session in the worktree", () => {
    const sessions = [session("one", "env-a")];
    expect(folderHasLiveSession("/worktrees/a/", sessions, environments, () => true)).toBe(true);
  });

  it("ignores sessions that are not running, archived or elsewhere", () => {
    const sessions = [session("idle", "env-a"), session("old", "env-a", true), session("main")];
    const live = new Set(["old", "main"]);
    expect(folderHasLiveSession("/worktrees/a", sessions, environments, (id) => live.has(id))).toBe(
      false,
    );
  });
});
