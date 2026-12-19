/**
 * An HTML file as a browser shows it, loaded from the local preview server. The script the server
 * adds swaps changed stylesheets and reloads the page for every other change.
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
  return (
    <iframe
      key={`${url}#${reloadKey}`}
      title={`Preview of ${path}`}
      src={url}
      className="h-full w-full border-0 bg-white"
      sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups"
    />
  );
}
