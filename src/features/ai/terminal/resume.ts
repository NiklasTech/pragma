import { invoke } from "@tauri-apps/api/core";

import type { ChatSession } from "@/shared/stores/ai";

type ResumableSession = Pick<
  ChatSession,
  "kind" | "cliProviderId" | "cliSessionId" | "cliAccountDir"
>;

const CLI_SESSION_ID = /^[A-Za-z0-9-]{8,64}$/;

/** CLIs that take the id of a new conversation from Pragma, and the command that finds it later. */
const PRAGMA_ID_CLIS: Record<string, string> = {
  "google-gemini": "gemini_session_exists",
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
  const existsCommand =
    session.kind === "terminal" && session.cliProviderId
      ? PRAGMA_ID_CLIS[session.cliProviderId]
      : undefined;
  if (!existsCommand) {
    return { command: fresh ? command : await resumeCommand(session, command), cliSessionId: null };
  }
  const known = session.cliSessionId;
  if (!fresh && known && CLI_SESSION_ID.test(known)) {
    try {
      const exists = await invoke<boolean>(existsCommand, { sessionId: known });
      return {
        command: `${command} ${exists ? "--resume" : "--session-id"} ${known}`,
        cliSessionId: known,
      };
    } catch {
      // Unsure whether the id is taken: a new one cannot clash with it.
    }
  }
  const id = crypto.randomUUID();
  return { command: `${command} --session-id ${id}`, cliSessionId: id };
}
