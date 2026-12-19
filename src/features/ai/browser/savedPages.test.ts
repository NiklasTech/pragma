import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  servers: [] as { root: string; url: string }[],
  start: vi.fn(),
}));

vi.mock("@/features/live-server/store", () => ({
  useLiveServersStore: { getState: () => ({ servers: mocks.servers, start: mocks.start }) },
}));

import { currentUrl, useBrowserHistoryStore } from "./history";
import { restorePage, useSavedPagesStore } from "./savedPages";

const shown = (leafId: string) => currentUrl(useBrowserHistoryStore.getState().byLeaf[leafId]);
const save = (url: string, liveRoot: string | null = null) =>
  useSavedPagesStore.getState().save("leaf", { url, liveRoot });

describe("saved pages", () => {
  beforeEach(() => {
    useBrowserHistoryStore.setState({ byLeaf: {} });
    useSavedPagesStore.setState({ byLeaf: {} });
    mocks.servers = [];
    mocks.start.mockReset();
  });

  it("shows the page of before the restart", async () => {
    save("http://localhost:3000/a");
    await restorePage("leaf");
    expect(shown("leaf")).toBe("http://localhost:3000/a");
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it("starts the live server again and follows it to another port", async () => {
    mocks.start.mockResolvedValue({ root: "/p", url: "http://localhost:5501/" });
    save("http://localhost:5500/site/a.html?x=1#top", "/p");
    await restorePage("leaf");
    expect(mocks.start).toHaveBeenCalledWith("/p");
    expect(shown("leaf")).toBe("http://localhost:5501/site/a.html?x=1#top");
  });

  it("uses a live server that already runs", async () => {
    mocks.servers = [{ root: "/p", url: "http://localhost:5500/" }];
    save("http://localhost:5500/", "/p");
    await restorePage("leaf");
    expect(mocks.start).not.toHaveBeenCalled();
    expect(shown("leaf")).toBe("http://localhost:5500/");
  });

  it("keeps the address when the folder cannot be served any more", async () => {
    mocks.start.mockRejectedValue(new Error("gone"));
    save("http://localhost:5500/", "/gone");
    await restorePage("leaf");
    expect(shown("leaf")).toBe("http://localhost:5500/");
  });

  it("leaves a pane alone that shows something, also when it does so meanwhile", async () => {
    mocks.start.mockImplementation(async () => {
      useBrowserHistoryStore.getState().navigate("leaf", "http://localhost:4000/");
      return { root: "/p", url: "http://localhost:5500/" };
    });
    save("http://localhost:5500/", "/p");
    await restorePage("leaf");
    await restorePage("leaf");
    expect(shown("leaf")).toBe("http://localhost:4000/");
    expect(mocks.start).toHaveBeenCalledTimes(1);
  });
});
