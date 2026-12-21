export function normalizePath(path: string): string {
  const replaced = path.replace(/\\/g, "/");
  const stack: string[] = [];
  for (const part of replaced.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      stack.pop();
      continue;
    }
    stack.push(part);
  }
  return `${replaced.startsWith("/") ? "/" : ""}${stack.join("/")}`;
}

export function isPathInside(root: string, path: string): boolean {
  const normalizedRoot = normalizePath(root);
  const normalizedPath = normalizePath(path);
  if (normalizedRoot.length === 0) return false;
  if (normalizedRoot === normalizedPath) return true;
  return normalizedPath.startsWith(`${normalizedRoot}/`);
}
