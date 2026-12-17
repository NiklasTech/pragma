import { normalizePath } from "@/features/ai/named-agents/folders";
import type { ChatSession, WorkEnvironment } from "@/shared/stores/ai";

import { sessionCwd } from "./cwd";

/** Whether a session that is running, and so may still commit, works in the folder. */
export function folderHasLiveSession(
  folder: string,
  sessions: readonly ChatSession[],
  environments: readonly WorkEnvironment[],
  isLive: (sessionId: string) => boolean,
): boolean {
  const target = normalizePath(folder);
  return sessions.some(
    (session) =>
      !session.archived &&
      normalizePath(sessionCwd(session, environments, session.rootPath)) === target &&
      isLive(session.id),
  );
}
