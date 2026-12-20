/** A tab that shows a file; tabs without a file have an empty path. */
interface NamedTab {
  id: string;
  name: string;
  path: string;
}

/** The last `count` folders above the file. */
function foldersOf(path: string, count: number): string {
  return path.split(/[\\/]/).slice(0, -1).filter(Boolean).slice(-count).join("/");
}

/** For open files that share a name, the shortest folder that tells each of them apart. */
export function tabFolders(tabs: readonly NamedTab[]): Map<string, string> {
  const pathsByName = new Map<string, Set<string>>();
  for (const { name, path } of tabs) {
    if (path) pathsByName.set(name, (pathsByName.get(name) ?? new Set()).add(path));
  }

  const folders = new Map<string, string>();
  for (const { id, name, path } of tabs) {
    const others = [...(pathsByName.get(name) ?? [])].filter((other) => other !== path);
    if (!path || others.length === 0) continue;
    const depth = path.split(/[\\/]/).length;
    let count = 1;
    while (
      count < depth &&
      others.some((other) => foldersOf(other, count) === foldersOf(path, count))
    ) {
      count += 1;
    }
    folders.set(id, foldersOf(path, count));
  }
  return folders;
}
