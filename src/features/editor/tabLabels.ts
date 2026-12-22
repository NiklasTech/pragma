import { tellApart } from "@/shared/lib/tellApart";

/** A tab that shows a file; tabs without a file have an empty path. */
interface NamedTab {
  id: string;
  name: string;
  path: string;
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
    folders.set(id, tellApart(path, others));
  }
  return folders;
}
