import { invoke } from "@tauri-apps/api/core";

import type { ChatSession } from "@/shared/stores/ai";

type ResumableSession = Pick<
  ChatSession,
  "kind" | "cliProviderId" | "cliSessionId" | "cliAccountDir"
>;

const CLI_SESSION_ID = /^[A-Za-z0-9_-]{8,64}$/;

/** A CLI that takes the id of a new conversation from Pragma, since it cannot report its own. */
interface PragmaIdCli {
  /** A new id in the form the CLI accepts. */
  newId: () => string;
  /** The flags that start a new conversation under `id`. */
  start: (id: string) => string;
  /** The flags that go on with `id`. */
  resume: (id: string) => string;
  /** The command that tells whether the CLI saved `id`; without one, `start` also resumes. */
  exists?: string;
}

const PRAGMA_ID_CLIS: Record<string, PragmaIdCli> = {
  "google-gemini": {
    newId: () => crypto.randomUUID(),
    start: (id) => `--session-id ${id}`,
    resume: (id) => `--resume ${id}`,
    exists: "gemini_session_exists",
  },
  // `-s` creates the session when it does not exist yet; OpenCode wants ids that begin with "ses".
  opencode: {
    newId: () => `ses_${crypto.randomUUID().replace(/-/g, "")}`,
    start: (id) => `-s ${id}`,
    resume: (id) => `-s ${id}`,
  },
};

/** The id of the conversation the CLI in this terminal can pick up again, if there is one. */
export function resumableCliSession(session: ResumableSession): string | null {
  if (session.kind !== "terminal" || !session.cliProviderId) return null;
  if (session.cliProviderId !== "anthropic-claude" && !PRAGMA_ID_CLIS[session.cliProviderId]) {
    return null;
  }
  const id = session.cliSessionId;
  return id && CLI_SESSION_ID.test(id) ? id : null;
}

/** The command that goes on with a Claude Code conversation, else `command` as it is. */
export async function resumeCommand(session: ResumableSession, command: string): Promise<string> {
  if (session.cliProviderId !== "anthropic-claude") return command;
  const id = resumableCliSession(session);
  if (!id) return command;
  const exists = await invoke<boolean>("claude_session_exists", {
    sessionId: id,
    configDir: session.cliAccountDir ?? null,
  }).catch(() => false);
  return exists ? `${command} --resume ${id}` : command;
}

export interface CliStart {
  command: string;
  /** The conversation's id when Pragma chose it, to store with the session. */
  cliSessionId: string | null;
}

/**
 * The command a terminal starts its CLI with. A CLI from `PRAGMA_ID_CLIS` goes on with its stored
 * conversation, or starts one under an id Pragma chose, since it cannot report the id itself.
 */
export async function cliStartCommand(
  session: ResumableSession,
  command: string,
  fresh: boolean,
): Promise<CliStart> {
  const cli =
    session.kind === "terminal" && session.cliProviderId
      ? PRAGMA_ID_CLIS[session.cliProviderId]
      : undefined;
  if (!cli) {
    return { command: fresh ? command : await resumeCommand(session, command), cliSessionId: null };
  }
  const known = session.cliSessionId;
  if (!fresh && known && CLI_SESSION_ID.test(known)) {
    try {
      const exists = cli.exists ? await invoke<boolean>(cli.exists, { sessionId: known }) : true;
      return {
        command: `${command} ${exists ? cli.resume(known) : cli.start(known)}`,
        cliSessionId: known,
      };
    } catch {
      // Unsure whether the id is taken: a new one cannot clash with it.
    }
  }
  const id = cli.newId();
  return { command: `${command} ${cli.start(id)}`, cliSessionId: id };
}
