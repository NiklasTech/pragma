import { describe, expect, it } from "vite-plus/test";

import { createSpace } from "@/shared/stores/spaces/model";

import { splitRepositories } from "./shownRepositories";

const spaces = ["a", "b", "c", "d", "e", "f", "g"].map((name) => createSpace(`/${name}`, name));
const ids = (items: { space: { id: string } }[]) => items.map((item) => item.space.id).join("");

describe("splitRepositories", () => {
  it("shows everything while it fits", () => {
    expect(splitRepositories(spaces.slice(0, 5), "a", 5).more).toEqual([]);
  });

  it("moves the rest into the menu but keeps the active one in the bar", () => {
    const first = splitRepositories(spaces, "a", 5);
    expect([ids(first.shown), ids(first.more)]).toEqual(["abcde", "fg"]);
    const late = splitRepositories(spaces, "g", 5);
    expect([ids(late.shown), ids(late.more)]).toEqual(["abcdg", "ef"]);
    expect(late.shown[4].index).toBe(6);
  });
});
