const LOCAL_URL =
  /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?::\d{1,5})?(?:\/[^\s'"<>`]*)?/i;

/**
 * The address a dev server prints when it is ready (`Local: http://localhost:5173/`), from
 * plain output lines. Only local addresses count, so a LAN address or a docs link is skipped;
 * an any-address host (`0.0.0.0`, `[::]`) becomes `localhost`, which the browser can open.
 */
export function findServerUrl(lines: readonly string[]): string | null {
  for (const line of lines) {
    const match = LOCAL_URL.exec(line);
    if (!match) continue;
    return match[0].replace(/[.,;:)]+$/, "").replace(/\/\/(?:0\.0\.0\.0|\[::\])/, "//localhost");
  }
  return null;
}

/** `localhost:5173` for a URL, the short form shown on a server's row. */
export function serverUrlLabel(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.port ? `${parsed.hostname}:${parsed.port}` : parsed.hostname;
  } catch {
    return url;
  }
}
