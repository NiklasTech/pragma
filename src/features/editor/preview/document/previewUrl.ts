import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";

/** The local web address a file is served at, so its relative links and images resolve. */
export function usePreviewUrl(path: string | null, root: string | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null);
    if (!path) return;
    let current = true;
    void invoke<string>("preview_url", { path, root })
      .then((next) => {
        if (current) setUrl(next);
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [path, root]);
  return url;
}

/**
 * Resolves a link or image of a previewed document: relative ones against the document's own
 * address, so `./img/logo.png` loads; web and in-page links stay as they are.
 */
export function resolvePreviewUrl(url: string, documentUrl: string | null): string {
  if (/^(?:[a-z][a-z0-9+.-]*:|#)/i.test(url) || !documentUrl) return url;
  try {
    return new URL(url, documentUrl).toString();
  } catch {
    return url;
  }
}
