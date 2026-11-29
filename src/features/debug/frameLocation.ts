import type { DebugStackFrame } from "./client";

/** `file:line` for a call stack row; adapters such as js-debug name sources by their full path. */
export function frameLocation(frame: DebugStackFrame): string {
  const source = frame.source?.name || frame.source?.path;
  if (!source) return `unknown:${frame.line}`;
  const file = source.split(/[\\/]/).filter(Boolean).pop() ?? source;
  return `${file}:${frame.line}`;
}
