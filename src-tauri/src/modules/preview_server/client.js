// Added to every page Pragma serves: swaps changed stylesheets in place and reloads the page for
// everything else, at the scroll position it had.
(() => {
  const script = document.currentScript;
  if (!script || !window.EventSource || window.__pragmaLive) return;
  window.__pragmaLive = true;
  const base = script.src.slice(0, script.src.lastIndexOf("/"));
  const key = `pragma-live-scroll:${location.pathname}${location.search}`;

  const saved = sessionStorage.getItem(key);
  if (saved) {
    sessionStorage.removeItem(key);
    const [x, y] = saved.split(",").map(Number);
    const restore = () => scrollTo({ left: x, top: y, behavior: "instant" });
    document.addEventListener("DOMContentLoaded", restore);
    addEventListener("load", restore);
  }

  const reload = () => {
    sessionStorage.setItem(key, `${scrollX},${scrollY}`);
    location.reload();
  };

  const swapStyles = () => {
    const links = [...document.querySelectorAll('link[rel~="stylesheet"][href]')].filter(
      (link) => new URL(link.href).origin === location.origin,
    );
    if (links.length === 0) return reload();
    for (const link of links) {
      const next = link.cloneNode();
      const url = new URL(link.href);
      url.searchParams.set("pragma-live", String(Date.now()));
      next.href = url.href;
      // The old sheet stays until the new one is there, so the page never shows unstyled.
      next.addEventListener("load", () => link.remove());
      next.addEventListener("error", () => next.remove());
      link.after(next);
    }
  };

  let lost = false;
  const events = new EventSource(`${base}/events`);
  events.addEventListener("css", swapStyles);
  events.addEventListener("reload", reload);
  events.addEventListener("error", () => {
    lost = true;
  });
  events.addEventListener("open", () => {
    // The server was away, so files may have changed without a message.
    if (lost) reload();
  });
})();
