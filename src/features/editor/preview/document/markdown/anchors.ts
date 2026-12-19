/** Scrolls to a heading or footnote and tells whether it exists; the sanitizer prefixes ids that come from the file itself. */
export function scrollToAnchor(container: HTMLElement, id: string): boolean {
  const target =
    container.querySelector(`[id="${CSS.escape(id)}"]`) ??
    container.querySelector(`[id="user-content-${CSS.escape(id)}"]`);
  target?.scrollIntoView({ block: "start", behavior: "smooth" });
  return target !== null;
}
