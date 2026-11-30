export interface RunOutputChunk {
  data: string;
  seq: number;
}

/**
 * Joins a process's earlier output with its live output: live chunks wait until the snapshot is
 * written, and only chunks numbered after it are shown, so nothing is lost or written twice.
 */
export function createRunOutputReplay(write: (data: string) => void) {
  let shownSeq: number | null = null;
  const pending: RunOutputChunk[] = [];

  const show = (chunk: RunOutputChunk) => {
    if (shownSeq !== null && chunk.seq <= shownSeq) return;
    shownSeq = chunk.seq;
    write(chunk.data);
  };

  return {
    live(chunk: RunOutputChunk) {
      if (shownSeq === null) pending.push(chunk);
      else show(chunk);
    },
    replay(snapshot: RunOutputChunk) {
      if (snapshot.data) write(snapshot.data);
      shownSeq = snapshot.seq;
      for (const chunk of pending.splice(0)) show(chunk);
    },
  };
}
