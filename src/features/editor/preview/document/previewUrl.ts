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

/**
 * The file behind an address of the preview server, or null for any other address. The served
 * folder is what remains of the document's own path without the part its address names.
 */
export function previewUrlToPath(
  url: string,
  documentUrl: string | null,
  documentPath: string,
): string | null {
  if (!documentUrl) return null;
  try {
    const target = new URL(url, documentUrl);
    const own = new URL(documentUrl);
    const [, token, ...ownParts] = own.pathname.split("/");
    const [, targetToken, ...parts] = target.pathname.split("/");
    if (target.origin !== own.origin || token !== targetToken) return null;
    const windows = documentPath.includes("\\");
    const folder = documentPath.split(/[\\/]/).slice(0, -ownParts.length);
    return [...folder, ...parts.map(decodeURIComponent)].join(windows ? "\\" : "/");
  } catch {
    return null;
  }
}

/** The link from one file to another, with forward slashes as on the web. */
export function relativePath(fromFile: string, toFile: string): string {
  const from = fromFile.split(/[\\/]/).slice(0, -1);
  const to = toFile.split(/[\\/]/);
  let shared = 0;
  while (shared < from.length && shared < to.length - 1 && from[shared] === to[shared]) shared += 1;
  return [...from.slice(shared).map(() => ".."), ...to.slice(shared)].join("/");
}
