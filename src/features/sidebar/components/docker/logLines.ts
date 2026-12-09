// Color and cursor codes many servers write to their log.
const ANSI = new RegExp(String.raw`\u001b\[[0-9;?]*[A-Za-z]`, "g");

/** The log's lines without color codes, and those that contain the query, ignoring case. */
export function filterLogLines(text: string, query: string): { lines: string[]; total: number } {
  const all = text.replace(ANSI, "").replace(/\r\n?/g, "\n").split("\n");
  if (all[all.length - 1] === "") all.pop();
  const needle = query.trim().toLowerCase();
  const lines = needle ? all.filter((line) => line.toLowerCase().includes(needle)) : all;
  return { lines, total: all.length };
}
