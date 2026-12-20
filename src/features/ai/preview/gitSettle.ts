export interface GitSettle {
  gitChanged: (root: string) => void;
  fileChanged: (root: string, run: () => void) => void;
  dispose: () => void;
}

/**
 * Holds a file change back for `delayMs` and drops it when git changes the same root shortly
 * before or after: a checkout, pull or rebase rewrites files that no agent wrote.
 */
export function createGitSettle(delayMs: number): GitSettle {
  const gitChangedAt = new Map<string, number>();
  const pending = new Map<string, ReturnType<typeof setTimeout>>();

  const cancel = (root: string) => {
    const timer = pending.get(root);
    if (timer === undefined) return;
    clearTimeout(timer);
    pending.delete(root);
  };

  return {
    gitChanged(root) {
      gitChangedAt.set(root, Date.now());
      cancel(root);
    },
    fileChanged(root, run) {
      const gitAt = gitChangedAt.get(root);
      if (gitAt !== undefined && Date.now() - gitAt < delayMs) return;
      cancel(root);
      pending.set(
        root,
        setTimeout(() => {
          pending.delete(root);
          run();
        }, delayMs),
      );
    },
    dispose() {
      for (const timer of pending.values()) clearTimeout(timer);
      pending.clear();
    },
  };
}
