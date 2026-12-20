import { invoke } from "@tauri-apps/api/core";

import type { RunProcess } from "@/shared/stores/runConfig";

const POLL_MS = 400;
/** How long a page may take to show up after some server printed an address. */
const OTHERS_MS = 8000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function showsPage(url: string): Promise<boolean> {
  return invoke<boolean>("address_shows_page", { url }).catch(() => false);
}

/**
 * The address to show, read from what the servers print. An API prints one too, so the first
 * address that answers with a page wins; when none does in time, the first one printed.
 */
export async function findPageAddress(
  processes: () => readonly RunProcess[],
  signal: AbortSignal,
): Promise<string | null> {
  let firstSeen: number | null = null;
  while (!signal.aborted) {
    const running = processes().filter((process) => process.status === "running");
    if (running.length === 0) return null;
    const urls = running.flatMap((process) => (process.url ? [process.url] : []));
    for (const url of urls) {
      if (await showsPage(url)) return signal.aborted ? null : url;
    }
    if (urls.length > 0) {
      firstSeen ??= Date.now();
      if (Date.now() - firstSeen >= OTHERS_MS) return signal.aborted ? null : urls[0];
    }
    await sleep(POLL_MS);
  }
  return null;
}
