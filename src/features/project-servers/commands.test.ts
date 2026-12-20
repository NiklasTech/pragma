import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import type { RunConfig } from "@/shared/stores/runConfig";

import { commandKey, firstPick, typedCommand, withChoice } from "./commands";

const config = (command: string, cwd: string, kind: RunConfig["kind"]): RunConfig => ({
  ...typedCommand(command, cwd),
  kind,
});

const lint = config("npm run lint", "/p/web", "task");
const dev = config("npm run dev", "/p/web", "server");
const api = config("python manage.py runserver", "/p/api", "server");

describe("project server commands", () => {
  it("preselects the server of the page's folder, and last time's choice once there is one", () => {
    expect([...firstPick([lint, dev, api], [], "/p/web")]).toEqual([commandKey(dev)]);
    expect([...firstPick([lint, dev, api], [dev, api], "/p/web")]).toEqual(
      [dev, api].map(commandKey),
    );
    expect(firstPick([api], [], "/p/web").size).toBe(0);
  });

  it("keeps a typed command from last time in the list without repeating found ones", () => {
    const typed = typedCommand("  ./run.sh  ", "/p");
    expect(typed.command).toBe("./run.sh");
    expect(withChoice([lint, dev], [typed, dev])).toEqual([typed, dev, lint]);
  });
});
