import { invoke } from "@tauri-apps/api/core";

import { useAIStore, type ChatSession } from "@/shared/stores/ai";

import { getTerminalCliSessionId } from "../terminal/runner";
import { sessionCwd, sessionEnvironment } from "../worktree/cwd";
import { CONTINUE_PROMPT } from "./actions";

const MAX_FILES = 40;

/** What `claude_session_summary` reads from a Claude Code transcript. */
export interface SessionSummary {
  goal: string | null;
  requests: string[];
  lastWords: string | null;
}

/** Everything the brief for the next CLI is written from. */
export interface BriefSource {
  from: string;
  to: string;
  summary: SessionSummary;
  changedFiles: string[];
  branch: string | null;
}

function bullets(items: readonly string[]): string {
  return items.map((item) => `- ${item.replace(/\s*\n\s*/g, " ")}`).join("\n");
}

/** The handoff brief: goal, later requests, changed files and where the agent stopped. */
export function composeBrief({ from, to, summary, changedFiles, branch }: BriefSource): string {
  const where = branch ? ` on the branch ${branch}` : "";
  const sections = [
    `You take over a task from ${from}, which stopped at its usage limit. You work in the same folder${where}.`,
  ];
  if (summary.goal) sections.push(`Goal:\n${summary.goal}`);
  const requests = summary.requests.filter((request) => request !== CONTINUE_PROMPT);
  if (requests.length > 0) sections.push(`Asked for later:\n${bullets(requests)}`);
  if (changedFiles.length > 0) {
    const shown = changedFiles.slice(0, MAX_FILES);
    const more = changedFiles.length - shown.length;
    sections.push(`Changed so far:\n${bullets(shown)}${more > 0 ? `\n- and ${more} more` : ""}`);
  } else {
    sections.push("No files are changed yet.");
  }
  if (summary.lastWords) sections.push(`Where ${from} stopped:\n${summary.lastWords}`);
  sections.push(
    `Check the changed files to see what is done, then finish what is still open. ${to} carries on from here, ${from} does not come back.`,
  );
  return sections.join("\n\n");
}

/** Reads the session's transcript and its changes for the brief. */
export async function loadBriefSource(
  session: ChatSession,
  from: string,
  to: string,
): Promise<BriefSource> {
  const { workEnvironments } = useAIStore.getState();
  const environment = sessionEnvironment(session, workEnvironments);
  const cwd = sessionCwd(session, workEnvironments, session.rootPath);
  const cliSessionId = getTerminalCliSessionId(session.id);
  const empty: SessionSummary = { goal: null, requests: [], lastWords: null };
  const [summary, changedFiles] = await Promise.all([
    cliSessionId
      ? invoke<SessionSummary>("claude_session_summary", {
          sessionId: cliSessionId,
          configDir: session.cliAccountDir ?? null,
        }).catch(() => empty)
      : Promise.resolve(empty),
    invoke<string[]>("git_session_changed_files", {
      path: cwd,
      baseBranch: environment?.kind === "worktree" ? (environment.baseBranch ?? null) : null,
    }).catch(() => []),
  ]);
  const branch = environment?.kind === "worktree" && environment.branch ? environment.branch : null;
  return { from, to, summary, changedFiles, branch };
}
