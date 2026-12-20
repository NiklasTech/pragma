import { describe, expect, it } from "vite-plus/test";

import { needsOwnServer } from "./ownServer";

const page = (body: string, head = "") =>
  `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;

describe("needsOwnServer", () => {
  it("sees sources that have to be built", () => {
    expect(
      needsOwnServer(
        page('<div id="root"></div><script type="module" src="/src/main.jsx"></script>'),
      ),
    ).toBe(true);
    expect(
      needsOwnServer(page("<h1>Hi</h1><script src='src/app.ts?v=1' type=module></script>")),
    ).toBe(true);
    expect(
      needsOwnServer(page("<h1>Hi</h1>", '<link rel="stylesheet" href="styles/app.scss">')),
    ).toBe(true);
  });

  it("sees templates the server fills in", () => {
    expect(needsOwnServer(page("<?php echo $title ?>"))).toBe(true);
    expect(needsOwnServer(page("<h1><%= title %></h1>"))).toBe(true);
    expect(needsOwnServer(page("{% block content %}{% endblock %}"))).toBe(true);
    expect(
      needsOwnServer(page("<h1>Hi</h1>", '<link rel="icon" href="%PUBLIC_URL%/favicon.ico">')),
    ).toBe(true);
  });

  it("sees a shell that shows nothing on its own", () => {
    expect(needsOwnServer(page("<app-root></app-root>"))).toBe(true);
  });

  it("leaves pages alone that a browser can show", () => {
    expect(needsOwnServer(page('<h1>Shop</h1><script src="app.js"></script>'))).toBe(false);
    expect(
      needsOwnServer(
        page('<div id="app"></div><script type="module" src="/assets/index-4f2.js"></script>'),
      ),
    ).toBe(false);
    expect(needsOwnServer(page("<p>{{ message }}</p><script src='vue.js'></script>"))).toBe(false);
    expect(
      needsOwnServer(
        page('<div id="root"></div><script type="text/babel" src="app.jsx"></script>'),
      ),
    ).toBe(false);
    expect(needsOwnServer(page(""))).toBe(false);
    expect(needsOwnServer(page('<a href="/a%20b%C3%BC.html">100%</a>'))).toBe(false);
  });
});
