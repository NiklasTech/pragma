import { describe, expect, it } from "vite-plus/test";
import { createRunOutputReplay } from "./runOutputReplay";

describe("createRunOutputReplay", () => {
  it("writes the snapshot first and then only the newer live chunks", () => {
    const written: string[] = [];
    const replay = createRunOutputReplay((data) => written.push(data));

    replay.live({ data: "b", seq: 2 });
    replay.live({ data: "c", seq: 3 });
    replay.replay({ data: "ab", seq: 2 });
    replay.live({ data: "c", seq: 3 });
    replay.live({ data: "d", seq: 4 });

    expect(written).toEqual(["ab", "c", "d"]);
  });

  it("shows live output right away for an empty snapshot", () => {
    const written: string[] = [];
    const replay = createRunOutputReplay((data) => written.push(data));
    replay.replay({ data: "", seq: 0 });
    replay.live({ data: "first", seq: 1 });
    expect(written).toEqual(["first"]);
  });
});
