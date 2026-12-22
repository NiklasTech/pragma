const EVENT = "focus-search";
/** How long a panel that still loads or slides in may answer a request. */
const PATIENCE_MS = 1000;
const RETRY_MS = 50;

let openUntil = 0;

function ask(): void {
  if (Date.now() >= openUntil) return;
  window.dispatchEvent(new CustomEvent(EVENT));
  setTimeout(ask, RETRY_MS);
}

/** Puts the cursor into the project search as soon as one is on screen. */
export function requestSearchFocus(): void {
  openUntil = Date.now() + PATIENCE_MS;
  ask();
}

/**
 * Answers requests with `focus`, which returns whether the field took the focus: the search of a
 * hidden tab cannot, and leaves the request to the visible one. Returns the cleanup.
 */
export function onSearchFocus(focus: () => boolean): () => void {
  const answer = () => {
    if (Date.now() < openUntil && focus()) openUntil = 0;
  };
  window.addEventListener(EVENT, answer);
  return () => window.removeEventListener(EVENT, answer);
}
