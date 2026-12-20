/** Sources no browser loads as they are; a server of the project has to build them first. */
const BUILT_SOURCE =
  /<(?:script|link)\b[^>]*\b(?:src|href)\s*=\s*["']?[^"'\s>]+\.(?:tsx?|jsx|mts|cts|vue|svelte|s[ac]ss)(?:\?[^"'\s>]*)?["'\s>][^>]*/gi;
/** Template tags only the project's own server fills in. */
const TEMPLATE = /<\?(?:php\b|=)|<%[=@-]?\s|\{%-?\s*\w|%[A-Z][A-Z_]{3,}%/;
/** Compiles its sources in the page itself. */
const COMPILED_IN_PAGE = /text\/babel/i;
const SHOWS_SOMETHING =
  /<(?:script|img|svg|canvas|video|audio|iframe|object|embed|input|button|hr|table)\b/i;

/** A body of nothing but empty elements: something puts the content in later. */
function isEmptyShell(html: string): boolean {
  const body = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(html)?.[1]?.replace(/<!--[\s\S]*?-->/g, "");
  if (!body || /<script\b/i.test(html) || SHOWS_SOMETHING.test(body)) return false;
  return /<[a-z]/i.test(body) && body.replace(/<[^>]*>/g, "").trim() === "";
}

/**
 * Whether a page only works through the project's own server. It goes by what the page contains,
 * not by a framework.
 */
export function needsOwnServer(html: string): boolean {
  const sources = html.match(BUILT_SOURCE) ?? [];
  return (
    sources.some((tag) => !COMPILED_IN_PAGE.test(tag)) || TEMPLATE.test(html) || isEmptyShell(html)
  );
}
