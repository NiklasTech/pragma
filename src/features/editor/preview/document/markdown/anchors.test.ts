import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { scrollToAnchor } from "./anchors";

let onResize: () => void = () => {};
let disconnected = 0;

class FakeResizeObserver {
  constructor(callback: () => void) {
    onResize = () => callback();
  }
  observe(): void {}
  disconnect(): void {
    disconnected += 1;
    onResize = () => {};
  }
}

class FakeContainer extends EventTarget {
  children = [];
  scrollHeight = 500;
  constructor(
    private readonly id: string,
    private readonly target: object,
  ) {
    super();
  }
  querySelector(selector: string): object | null {
    return selector === `[id="${this.id}"]` ? this.target : null;
  }
}

function documentWith(id: string): { container: HTMLElement; scrolls: ScrollIntoViewOptions[] } {
  const scrolls: ScrollIntoViewOptions[] = [];
  const target = { scrollIntoView: (options: ScrollIntoViewOptions) => scrolls.push(options) };
  return { container: new FakeContainer(id, target) as unknown as HTMLElement, scrolls };
}

function growTo(container: HTMLElement, height: number): void {
  Object.defineProperty(container, "scrollHeight", { configurable: true, value: height });
  onResize();
}

beforeEach(() => {
  vi.useFakeTimers();
  disconnected = 0;
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  vi.stubGlobal("CSS", { escape: (value: string) => value });
});

afterEach(() => {
  vi.runAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("scrollToAnchor", () => {
  it("finds headings and prefixed ids, and tells when there is none", () => {
    expect(scrollToAnchor(documentWith("setup").container, "setup")).toBe(true);
    expect(scrollToAnchor(documentWith("user-content-fn-1").container, "fn-1")).toBe(true);
    expect(scrollToAnchor(documentWith("setup").container, "usage")).toBe(false);
  });

  it("returns to the heading when an image above it loads during the jump", () => {
    const { container, scrolls } = documentWith("setup");
    scrollToAnchor(container, "setup");
    onResize();
    expect(scrolls).toHaveLength(1);
    growTo(container, 900);
    expect(scrolls).toEqual([{ block: "start", behavior: "smooth" }, { block: "start" }]);
  });

  it("lets go once the reader scrolls or the document had time to settle", () => {
    const first = documentWith("setup");
    scrollToAnchor(first.container, "setup");
    first.container.dispatchEvent(new Event("wheel"));
    growTo(first.container, 900);
    expect(first.scrolls).toHaveLength(1);

    const second = documentWith("setup");
    scrollToAnchor(second.container, "setup");
    vi.advanceTimersByTime(5000);
    growTo(second.container, 900);
    expect(second.scrolls).toHaveLength(1);
    expect(disconnected).toBe(2);
  });
});
