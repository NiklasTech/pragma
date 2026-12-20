/** How long a late image may still push the target away after a jump. */
const SETTLE_MS = 3000;
const TAKE_OVER_EVENTS = ["wheel", "pointerdown", "keydown", "touchstart"] as const;

let releaseLastJump: (() => void) | null = null;

/** Keeps the target at the top while the document still grows, until the reader takes over. */
function holdAtTop(container: HTMLElement, target: Element): void {
  releaseLastJump?.();
  let height = container.scrollHeight;
  const observer = new ResizeObserver(() => {
    if (container.scrollHeight === height) return;
    height = container.scrollHeight;
    target.scrollIntoView({ block: "start" });
  });
  for (const child of container.children) observer.observe(child);
  const release = () => {
    observer.disconnect();
    clearTimeout(timer);
    for (const name of TAKE_OVER_EVENTS) container.removeEventListener(name, release);
    if (releaseLastJump === release) releaseLastJump = null;
  };
  const timer = setTimeout(release, SETTLE_MS);
  for (const name of TAKE_OVER_EVENTS) {
    container.addEventListener(name, release, { passive: true });
  }
  releaseLastJump = release;
}

/** Scrolls to a heading or footnote and tells whether it exists; the sanitizer prefixes ids that come from the file itself. */
export function scrollToAnchor(container: HTMLElement, id: string): boolean {
  const target =
    container.querySelector(`[id="${CSS.escape(id)}"]`) ??
    container.querySelector(`[id="user-content-${CSS.escape(id)}"]`);
  if (!target) return false;
  target.scrollIntoView({ block: "start", behavior: "smooth" });
  holdAtTop(container, target);
  return true;
}
