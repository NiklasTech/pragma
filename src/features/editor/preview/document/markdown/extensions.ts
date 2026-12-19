/** ```math fences become $$ blocks, which the math plugin renders, as on GitHub. */
export function mathFencesToBlocks(body: string): string {
  return body.replace(
    /^([ \t]*)(`{3,}|~{3,})math[ \t]*\r?\n([\s\S]*?)\r?\n\1\2[ \t]*$/gm,
    (_match, indent: string, _fence: string, content: string) =>
      `${indent}$$\n${content}\n${indent}$$`,
  );
}

/** Whether the text may hold math; the math renderer is only loaded for such documents. */
export function mayHaveMath(body: string): boolean {
  return /\$[^\s$][^$\n]*\$|\$\$|\\\(|\\\[/.test(body);
}

export function hasMermaid(body: string): boolean {
  return /^[ \t]*(`{3,}|~{3,})mermaid\b/m.test(body);
}
