import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { CLIManifest } from "@/shared/stores/ai";

const mocks = vi.hoisted(() => ({
  createAgentSession: vi.fn(),
  createShellSession: vi.fn(),
  deliverTerminalPrompt: vi.fn(),
  sendChatTasks: vi.fn(),
  assignSession: vi.fn(),
  focusLeaf: vi.fn(),
  placeLayout: vi.fn(),
  servePage: vi.fn(),
  navigate: vi.fn(),
  add: vi.fn(),
  activate: vi.fn(),
  manifests: [] as CLIManifest[],
}));

vi.mock("@/shared/stores/ai", () => ({
  useAIStore: { getState: () => ({ cliManifests: mocks.manifests }) },
}));
vi.mock("@/shared/stores/openRepositories", () => ({
  findRepository: (paths: string[], path: string) => (paths.includes(path) ? path : null),
  useOpenRepositoriesStore: {
    getState: () => ({
      spaces: [],
      paths: ["/repo"],
      addTab: () => "tab",
      add: mocks.add,
      activate: mocks.activate,
    }),
  },
}));
vi.mock("@/features/live-server/openLive", () => ({ servePage: mocks.servePage }));
vi.mock("../browser/history", () => ({
  useBrowserHistoryStore: { getState: () => ({ navigate: mocks.navigate }) },
}));
vi.mock("@/shared/stores/spaces/model", () => ({ findSpaceByFolder: () => ({ id: "space" }) }));
vi.mock("../children/terminalPrompt", () => ({
  deliverTerminalPrompt: mocks.deliverTerminalPrompt,
}));
vi.mock("../terminal/shell", () => ({
  SHELL_PROVIDER_ID: "shell",
  SHELL_TITLE: "Shell",
  createShellSession: mocks.createShellSession,
}));
vi.mock("./launch", () => ({ createAgentSession: mocks.createAgentSession }));
vi.mock("./chatTasks", () => ({ sendChatTasks: mocks.sendChatTasks }));
vi.mock("./store", () => ({
  useAgentsPanesStore: {
    getState: () => ({
      assignSession: mocks.assignSession,
      focusLeaf: mocks.focusLeaf,
      placeLayout: mocks.placeLayout,
    }),
  },
}));

import { QUICK_LAYOUTS, agentPane } from "../quickStart/quickStart";
import { openLayoutPreset } from "./openLayoutPreset";

const claude = {
  id: "claude",
  name: "Claude Code",
  uses_acp: true,
  offers_terminal: true,
} as CLIManifest;

describe("openLayoutPreset", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.manifests = [claude];
    mocks.createAgentSession.mockResolvedValue({ id: "agent" });
    let shells = 0;
    mocks.createShellSession.mockImplementation(async () => ({ id: `shell-${++shells}` }));
  });

  it("starts a chat beside two shells, focuses it and leaves the task to it", async () => {
    const layout = QUICK_LAYOUTS[1].build(agentPane({ kind: "cli", manifestId: "claude" }, "chat"));
    await openLayoutPreset("/repo", { id: "q", name: "Q", layout }, { task: "Fix it" });

    expect(mocks.createAgentSession.mock.calls[0][2]).toBe("chat");
    expect(mocks.assignSession.mock.calls.map(([, , id]) => id)).toEqual([
      "agent",
      "shell-1",
      "shell-2",
    ]);
    const agentLeaf = mocks.assignSession.mock.calls[0][1];
    expect(mocks.focusLeaf).toHaveBeenCalledWith("/repo", agentLeaf);
    expect(mocks.sendChatTasks).toHaveBeenCalledWith("/repo", [
      { sessionId: "agent", prompt: "Fix it" },
    ]);
    expect(mocks.deliverTerminalPrompt).not.toHaveBeenCalled();
  });

  it("types the task into a terminal agent, also when a CLI has no chat", async () => {
    mocks.manifests = [{ ...claude, uses_acp: false }];
    const layout = agentPane({ kind: "cli", manifestId: "claude" }, "chat");
    await openLayoutPreset("/repo", { id: "q", name: "Q", layout }, { task: "Fix it" });

    expect(mocks.createAgentSession.mock.calls[0][2]).toBe("terminal");
    expect(mocks.deliverTerminalPrompt).toHaveBeenCalledWith("agent", "Fix it");
    expect(mocks.sendChatTasks).toHaveBeenCalledWith("/repo", []);
  });

  it("starts commands, pages and panes of another repository", async () => {
    mocks.servePage.mockResolvedValue("http://localhost:5500/site/index.html");
    await openLayoutPreset("/repo", {
      id: "t",
      name: "T",
      layout: {
        type: "split",
        direction: "horizontal",
        sizes: [30, 30, 40],
        children: [
          { type: "pane", start: "shell", name: "Dev", command: "npm run dev", rootPath: "/api" },
          { type: "pane", start: "live", path: "site/index.html" },
          { type: "pane", start: "preview", path: "README.md" },
        ],
      },
    });

    expect(mocks.add).toHaveBeenCalledWith("/api");
    expect(mocks.activate).toHaveBeenCalledWith("/repo");
    expect(mocks.createShellSession.mock.calls[0]).toMatchObject(["/api", { title: "Dev" }]);
    expect(mocks.assignSession.mock.calls[0]).toEqual([
      "/repo",
      expect.any(String),
      "shell-1",
      "/api",
    ]);
    expect(mocks.deliverTerminalPrompt).toHaveBeenCalledWith("shell-1", "npm run dev");
    expect(mocks.servePage).toHaveBeenCalledWith("/repo/site/index.html", false, "/repo");
    const [tab, root] = mocks.placeLayout.mock.calls[0];
    expect(tab).toBe("tab");
    const [, live, preview] = root.children.map(
      (child: { children: { id: string; browser?: true; preview?: string }[] }) =>
        child.children[0],
    );
    expect([live.browser, preview.preview]).toEqual([true, "/repo/README.md"]);
    expect(mocks.navigate).toHaveBeenCalledWith(live.id, "http://localhost:5500/site/index.html");
  });

  it("goes on with the other panes when one cannot start", async () => {
    mocks.manifests = [];
    const layout = QUICK_LAYOUTS[1].build(agentPane({ kind: "cli", manifestId: "gone" }));
    await openLayoutPreset("/repo", { id: "q", name: "Q", layout });
    expect(mocks.createShellSession).toHaveBeenCalledTimes(2);
  });
});
