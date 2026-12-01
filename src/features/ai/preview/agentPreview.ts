const PREVIEWABLE = /\.(md|mdx|markdown|html?)$/i;
const SKIPPED = /[\\/](node_modules|\.git|dist|build|\.next|target)[\\/]/;

export interface PreviewSessionPlace {
  sessionId: string;
  /** The folder the agent works in: the project checkout or its worktree. */
  cwd: string;
  working: boolean;
}

function inside(path: string, folder: string): boolean {
  const prefix = `${folder.replace(/[\\/]+$/, "").replace(/\\/g, "/")}/`;
  return path.replace(/\\/g, "/").startsWith(prefix);
}

/**
 * The Markdown or HTML file a working agent just wrote, with the agent: the last previewable
 * path in the change that lies in a working session's folder. Build output and dependencies
 * do not count.
 */
export function agentPreviewTarget(
  paths: readonly string[],
  sessions: readonly PreviewSessionPlace[],
): { sessionId: string; path: string } | null {
  for (let i = paths.length - 1; i >= 0; i--) {
    const path = paths[i];
    if (!PREVIEWABLE.test(path) || SKIPPED.test(path)) continue;
    const session = sessions.find((item) => item.working && inside(path, item.cwd));
    if (session) return { sessionId: session.sessionId, path };
  }
  return null;
}

export function isPreviewableFile(path: string): boolean {
  return PREVIEWABLE.test(path);
}
