import { describe, expect, it } from "vite-plus/test";

import { currentUrl, EMPTY_HISTORY as EMPTY, pushUrl, stepHistory, visitUrl } from "./history";

describe("browser history", () => {
  it("walks back and forward within its own entries", () => {
    const visited = pushUrl(pushUrl(EMPTY, "http://localhost:3000/"), "http://localhost:3000/a");
    const back = stepHistory(visited, -1);
    expect(currentUrl(back)).toBe("http://localhost:3000/");
    expect(stepHistory(back, -1)).toBe(back);
    expect(currentUrl(stepHistory(back, 1))).toBe("http://localhost:3000/a");
  });

  it("drops forward entries on a new navigation", () => {
    const visited = pushUrl(pushUrl(EMPTY, "http://localhost/a"), "http://localhost/b");
    const next = pushUrl(stepHistory(visited, -1), "http://localhost/c");
    expect(next.entries).toEqual(["http://localhost/a", "http://localhost/c"]);
  });

  it("reloads instead of duplicating the current URL", () => {
    const visited = pushUrl(EMPTY, "http://localhost/a");
    const again = pushUrl(visited, "http://localhost/a");
    expect(again.entries).toHaveLength(1);
    expect(again.frame.token).toBe(visited.frame.token + 1);
  });

  it("follows the page's own links without loading the frame again", () => {
    const start = pushUrl(EMPTY, "http://localhost/");
    const followed = visitUrl(start, "http://localhost/a", false);
    expect(currentUrl(followed)).toBe("http://localhost/a");
    expect(followed.frame).toEqual(start.frame);
    expect(visitUrl(followed, "http://localhost/a", false)).toBe(followed);
    const back = stepHistory(followed, -1);
    expect(back.frame.url).toBe("http://localhost/");
    expect(currentUrl(visitUrl(followed, "http://localhost/", false))).toBe("http://localhost/");
  });

  it("replaces the entry for a redirect", () => {
    const redirected = visitUrl(
      pushUrl(EMPTY, "http://localhost/"),
      "http://localhost/login",
      true,
    );
    expect(redirected.entries).toEqual(["http://localhost/login"]);
    expect(redirected.frame.url).toBe("http://localhost/");
  });
});
