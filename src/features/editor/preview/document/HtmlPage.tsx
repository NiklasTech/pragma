import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";

import { unlistenQuietly } from "@/shared/lib/unlisten";

import { touchesFolder } from "./pageChanges";

const RELOAD_DELAY_MS = 150;

/**
 * An HTML file as a browser shows it: loaded from the local preview server, so its stylesheets,
 * scripts and images load, and reloaded when a file in its folder changes.
 */
export function HtmlPage({
  url,
  path,
  reloadKey,
}: {
  url: string;
  path: string;
  /** Changes to reload the page by hand. */
  reloadKey: number;
}) {
  const [changes, setChanges] = useState(0);
  const folder = path.replace(/[\\/][^\\/]*$/, "");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let disposed = false;
    void listen<{ root: string; paths: string[] }>("workspace-fs-changed", (event) => {
      if (!touchesFolder(event.payload.paths, folder)) return;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setChanges((count) => count + 1), RELOAD_DELAY_MS);
    }).then((stop) => {
      if (disposed) void unlistenQuietly(stop);
      else unlisten = stop;
    });
    return () => {
      disposed = true;
      if (timer.current) clearTimeout(timer.current);
      void unlistenQuietly(unlisten);
    };
  }, [folder]);

  return (
    <iframe
      key={`${url}#${reloadKey}:${changes}`}
      title={`Preview of ${path}`}
      src={url}
      className="h-full w-full border-0 bg-white"
      sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups"
    />
  );
}
