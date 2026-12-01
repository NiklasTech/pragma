/** Whether a file change concerns a page in `folder`: the page itself or a file next to or below it. */
export function touchesFolder(paths: readonly string[], folder: string): boolean {
  const prefix = `${folder.replace(/[\\/]+$/, "")}/`;
  return paths.some((path) => path.replace(/\\/g, "/").startsWith(prefix.replace(/\\/g, "/")));
}
