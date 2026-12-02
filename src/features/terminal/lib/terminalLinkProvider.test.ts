import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("@/shared/lib/shortcuts", () => ({ getIsMac: () => true }));
vi.mock("./openTerminalPath", () => ({ openTerminalPath: vi.fn() }));

import { hyperlinkHandler } from "./terminalLinkProvider";

const range = { start: { x: 1, y: 1 }, end: { x: 10, y: 1 } };

function click(metaKey: boolean): MouseEvent {
  return { metaKey, ctrlKey: false, preventDefault: vi.fn() } as unknown as MouseEvent;
}

describe("hyperlinkHandler", () => {
  it("opens an OSC 8 link on Cmd-click instead of xterm's window.open", () => {
    const open = vi.fn();
    hyperlinkHandler(open).activate(click(true), "https://example.com/docs", range);
    expect(open).toHaveBeenCalledWith("https://example.com/docs");
  });

  it("leaves a plain click to text selection", () => {
    const open = vi.fn();
    hyperlinkHandler(open).activate(click(false), "https://example.com", range);
    expect(open).not.toHaveBeenCalled();
  });
});
