import { readFileSync } from "node:fs";

import { describe, expect, it } from "vite-plus/test";

/** The npm package of each crate the frontend talks to. */
const PAIRS: [crate: string, npm: string][] = [
  ["tauri", "@tauri-apps/api"],
  ...["clipboard-manager", "dialog", "log", "notification", "process", "updater"].map(
    (plugin): [string, string] => [`tauri-plugin-${plugin}`, `@tauri-apps/plugin-${plugin}`],
  ),
];

const minor = (version: string | undefined) => version?.split(".").slice(0, 2).join(".");

const cargoLock = readFileSync("src-tauri/Cargo.lock", "utf8");

function crateVersion(name: string): string | undefined {
  return new RegExp(`name = "${name}"\\r?\\nversion = "([^"]+)"`).exec(cargoLock)?.[1];
}

function npmVersion(name: string): string {
  return JSON.parse(readFileSync(`node_modules/${name}/package.json`, "utf8")).version;
}

describe("Tauri versions", () => {
  // `tauri build` refuses a different minor version, which only shows up in a release.
  it.each(PAIRS)("%s and %s are on the same minor version", (crate, npm) => {
    expect(minor(npmVersion(npm))).toBe(minor(crateVersion(crate)));
  });
});
