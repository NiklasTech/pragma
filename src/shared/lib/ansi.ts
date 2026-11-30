const ESC = String.fromCharCode(0x1b);
const BEL = String.fromCharCode(0x07);
// CSI sequences (colors, cursor moves) and OSC sequences (titles, hyperlinks).
const ANSI_SEQUENCE = new RegExp(
  `${ESC}\\[[0-9;?]*[ -/]*[@-~]|${ESC}\\][^${BEL}${ESC}]*(${BEL}|${ESC}\\\\)`,
  "g",
);

export function stripAnsi(text: string): string {
  return text.replace(ANSI_SEQUENCE, "");
}
