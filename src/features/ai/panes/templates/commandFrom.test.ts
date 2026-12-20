import { describe, expect, it } from "vite-plus/test";

import { commandFrom } from "./commandFrom";

describe("commandFrom", () => {
  it("runs a command of the project folder as it is", () => {
    expect(commandFrom({ command: "make serve", cwd: "/p" }, "/p", false)).toBe("make serve");
    expect(commandFrom({ command: "make serve" }, "/p", false)).toBe("make serve");
  });

  it("goes into the folder of a command first", () => {
    const config = { command: "npm run dev", cwd: "/p/apps/web" };
    expect(commandFrom(config, "/p", false)).toBe('cd "apps/web" && npm run dev');
    expect(commandFrom({ ...config, cwd: "C:\\p\\web" }, "C:\\p", true)).toBe(
      'cd "web" ; npm run dev',
    );
  });
});
