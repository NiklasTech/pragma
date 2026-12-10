import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { cliStartCommand, resumableCliSession, resumeCommand } from "./resume";

const claude = {
  kind: "terminal",
  cliProviderId: "anthropic-claude",
  cliSessionId: "0f2c7f0a-1111-2222-3333-444455556666",
} as const;

describe("resumeCommand", () => {
  beforeEach(() => {
    invoke.mockReset();
  });

  it("resumes a conversation the account still holds", async () => {
    invoke.mockResolvedValue(true);
    expect(await resumeCommand({ ...claude, cliAccountDir: "/acc" }, "claude")).toBe(
      `claude --resume ${claude.cliSessionId}`,
    );
    expect(invoke).toHaveBeenCalledWith("claude_session_exists", {
      sessionId: claude.cliSessionId,
      configDir: "/acc",
    });
  });

  it("starts fresh without a transcript or when the check fails", async () => {
    invoke.mockResolvedValueOnce(false);
    expect(await resumeCommand(claude, "claude")).toBe("claude");
    invoke.mockRejectedValueOnce("no account");
    expect(await resumeCommand(claude, "claude")).toBe("claude");
  });

  it("leaves other CLIs, chats and odd ids alone", async () => {
    expect(resumableCliSession({ ...claude, cliProviderId: "openai-codex" })).toBeNull();
    expect(resumableCliSession({ ...claude, kind: "agent" })).toBeNull();
    expect(resumableCliSession({ ...claude, cliSessionId: "x; rm -rf" })).toBeNull();
    expect(await resumeCommand({ ...claude, cliSessionId: undefined }, "claude")).toBe("claude");
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("cliStartCommand", () => {
  const gemini = {
    kind: "terminal",
    cliProviderId: "google-gemini",
    cliSessionId: "11111111-2222-4333-8444-555555555555",
  } as const;
  const id = /^[0-9a-f-]{36}$/;

  beforeEach(() => {
    invoke.mockReset();
  });

  it("gives a new Gemini conversation an id Pragma keeps", async () => {
    const start = await cliStartCommand({ ...gemini, cliSessionId: undefined }, "gemini", false);
    expect(start.cliSessionId).toMatch(id);
    expect(start.command).toBe(`gemini --session-id ${start.cliSessionId}`);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("resumes a stored Gemini conversation, or starts it under its id when it has no file", async () => {
    invoke.mockResolvedValueOnce(true);
    expect(await cliStartCommand(gemini, "gemini", false)).toEqual({
      command: `gemini --resume ${gemini.cliSessionId}`,
      cliSessionId: gemini.cliSessionId,
    });
    expect(invoke).toHaveBeenCalledWith("gemini_session_exists", {
      sessionId: gemini.cliSessionId,
    });
    invoke.mockResolvedValueOnce(false);
    expect((await cliStartCommand(gemini, "gemini", false)).command).toBe(
      `gemini --session-id ${gemini.cliSessionId}`,
    );
  });

  it("takes a new id when asked for a fresh start or when the check fails", async () => {
    const fresh = await cliStartCommand(gemini, "gemini", true);
    expect(fresh.cliSessionId).not.toBe(gemini.cliSessionId);
    invoke.mockRejectedValueOnce("no folder");
    const failed = await cliStartCommand(gemini, "gemini", false);
    expect(failed.cliSessionId).toMatch(id);
    expect(failed.cliSessionId).not.toBe(gemini.cliSessionId);
  });

  it("leaves Claude Code to its own resume and other CLIs as they are", async () => {
    invoke.mockResolvedValueOnce(true);
    expect(await cliStartCommand(claude, "claude", false)).toEqual({
      command: `claude --resume ${claude.cliSessionId}`,
      cliSessionId: null,
    });
    expect(await cliStartCommand(claude, "claude", true)).toEqual({
      command: "claude",
      cliSessionId: null,
    });
    expect(
      await cliStartCommand({ ...claude, cliProviderId: "openai-codex" }, "codex", false),
    ).toEqual({ command: "codex", cliSessionId: null });
  });

  it("hands OpenCode an id it accepts and goes on with it by the same flag", async () => {
    const opencode = { kind: "terminal", cliProviderId: "opencode" } as const;
    const first = await cliStartCommand(opencode, "opencode", false);
    expect(first.cliSessionId).toMatch(/^ses_[0-9a-f]{32}$/);
    expect(first.command).toBe(`opencode -s ${first.cliSessionId}`);
    const stored = "ses_d9dca740affeGU3ido9HH4zoh8";
    expect(await cliStartCommand({ ...opencode, cliSessionId: stored }, "opencode", false)).toEqual(
      { command: `opencode -s ${stored}`, cliSessionId: stored },
    );
    expect(resumableCliSession({ ...opencode, cliSessionId: stored })).toBe(stored);
    expect(invoke).not.toHaveBeenCalled();
  });
});
