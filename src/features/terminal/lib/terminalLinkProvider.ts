import type { IBufferLine, ILink, ILinkHandler, ILinkProvider, Terminal } from "@xterm/xterm";
import { getIsMac } from "@/shared/lib/shortcuts";
import { findPathLinks, isLinkModifier } from "@/shared/lib/terminalLinks";
import { openTerminalPath } from "./openTerminalPath";
import { continuesRow, joinRows, type TerminalRow } from "./terminalRows";

const MAX_JOINED_ROWS = 10;

/** The row's text and, for every character, the 1-based cell column it starts in. */
function readRow(terminal: Terminal, y: number): TerminalRow | null {
  const line: IBufferLine | undefined = terminal.buffer.active.getLine(y - 1);
  if (!line) return null;
  let text = "";
  const columns: number[] = [];
  for (let x = 0; x < terminal.cols; x++) {
    const cell = line.getCell(x);
    if (!cell || cell.getWidth() === 0) continue;
    const chars = cell.getChars() || " ";
    for (let i = 0; i < chars.length; i++) columns.push(x + 1);
    text += chars;
  }
  return { text, columns, wrapped: line.isWrapped };
}

/** The rows around `y` that form one line of output, so a path cut over two rows is whole. */
function logicalLine(
  terminal: Terminal,
  y: number,
): { rows: TerminalRow[]; firstY: number } | null {
  const current = readRow(terminal, y);
  if (!current) return null;
  const rows = [current];
  let firstY = y;
  for (let i = 1; i < MAX_JOINED_ROWS; i++) {
    const previous = readRow(terminal, firstY - 1);
    if (!previous || !continuesRow(previous, rows[0], terminal.cols)) break;
    rows.unshift(previous);
    firstY--;
  }
  for (let i = 1; i < MAX_JOINED_ROWS; i++) {
    const next = readRow(terminal, firstY + rows.length);
    if (!next || !continuesRow(rows[rows.length - 1], next, terminal.cols)) break;
    rows.push(next);
  }
  return { rows, firstY };
}

/** Cmd- or Ctrl-click on a file path in the terminal opens it in the editor. */
export function pathLinkProvider(terminal: Terminal, cwd: () => string | null): ILinkProvider {
  const isMac = getIsMac();
  return {
    provideLinks(y, callback) {
      const line = logicalLine(terminal, y);
      if (!line) {
        callback(undefined);
        return;
      }
      const { text, positions } = joinRows(line.rows, line.firstY);
      const links: ILink[] = findPathLinks(text)
        .map((link) => ({ link, start: positions[link.start], end: positions[link.end - 1] }))
        .filter(({ start, end }) => start && end && start.y <= y && end.y >= y)
        .map(({ link, start, end }) => ({
          range: { start, end },
          text: text.slice(link.start, link.end),
          decorations: { pointerCursor: true, underline: true },
          activate: (event: MouseEvent) => {
            if (!isLinkModifier(event, isMac)) return;
            event.preventDefault();
            void openTerminalPath(link, cwd());
          },
        }));
      callback(links.length > 0 ? links : undefined);
    },
  };
}

/** URL clicks need the same modifier as paths, so a plain click only selects text. */
export function urlLinkHandler(
  open: (url: string) => void,
): (event: MouseEvent, url: string) => void {
  const isMac = getIsMac();
  return (event, url) => {
    if (!isLinkModifier(event, isMac)) return;
    event.preventDefault();
    open(url);
  };
}

/** OSC 8 hyperlinks from CLIs; xterm's default handler calls window.open, which the webview ignores. */
export function hyperlinkHandler(open: (url: string) => void): ILinkHandler {
  const activate = urlLinkHandler(open);
  return { activate: (event, text) => activate(event, text), allowNonHttpProtocols: false };
}
