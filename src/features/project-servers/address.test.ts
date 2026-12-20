import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

import type { RunProcess } from "@/shared/stores/runConfig";

import { findPageAddress } from "./address";

const process = (
  id: string,
  url?: string,
  status: RunProcess["status"] = "running",
): RunProcess => ({
  id,
  url,
  status,
  configName: id,
  command: id,
  rootPath: "/p",
  exitCode: null,
  output: [],
});

const API = "http://localhost:3001/api";
const WEB = "http://localhost:5180/";

describe("findPageAddress", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    invokeMock.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("waits for the address that shows a page and skips an API", async () => {
    invokeMock.mockImplementation(
      async (_command: string, { url }: { url: string }) => url === WEB,
    );
    let processes = [process("api", API), process("web")];
    const found = findPageAddress(() => processes, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(2000);
    processes = [process("api", API), process("web", WEB)];
    await vi.advanceTimersByTimeAsync(500);
    expect(await found).toBe(WEB);
  });

  it("takes the first address when none answers with a page in time", async () => {
    invokeMock.mockResolvedValue(false);
    const found = findPageAddress(() => [process("api", API)], new AbortController().signal);
    await vi.advanceTimersByTimeAsync(9000);
    expect(await found).toBe(API);
  });

  it("gives up when every server has ended or the view is gone", async () => {
    expect(
      await findPageAddress(() => [process("web", WEB, "failed")], new AbortController().signal),
    ).toBeNull();
    const gone = new AbortController();
    const found = findPageAddress(() => [process("web")], gone.signal);
    gone.abort();
    await vi.advanceTimersByTimeAsync(500);
    expect(await found).toBeNull();
  });
});
