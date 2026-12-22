/** The last `count` folders above the file or folder. */
function foldersAbove(path: string, count: number): string {
  return path.split(/[\\/]/).slice(0, -1).filter(Boolean).slice(-count).join("/");
}

/** The shortest parent folder that tells `path` from `others`, which have the same name. */
export function tellApart(path: string, others: readonly string[]): string {
  const depth = path.split(/[\\/]/).length;
  let count = 1;
  while (
    count < depth &&
    others.some((other) => foldersAbove(other, count) === foldersAbove(path, count))
  ) {
    count += 1;
  }
  return foldersAbove(path, count);
}
