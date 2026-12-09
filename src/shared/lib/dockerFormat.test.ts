import { describe, expect, it } from "vite-plus/test";

import { dockerSize, usedBy } from "./dockerFormat";

describe("dockerSize", () => {
  it("prints decimal units like the docker CLI", () => {
    expect(dockerSize(512)).toBe("512 B");
    expect(dockerSize(4_200)).toBe("4.2 kB");
    expect(dockerSize(187_000_000)).toBe("187 MB");
    expect(dockerSize(1_530_000_000)).toBe("1.5 GB");
  });
});

describe("usedBy", () => {
  it("names up to two containers and counts the rest", () => {
    expect(usedBy([])).toBe("unused");
    expect(usedBy(["db"])).toBe("used by db");
    expect(usedBy(["db", "web"])).toBe("used by db, web");
    expect(usedBy(["db", "web", "worker"])).toBe("used by db and 2 more");
  });
});
