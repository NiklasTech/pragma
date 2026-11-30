import { stripAnsi } from "@/shared/lib/ansi";

export { stripAnsi };

const LOCAL_URL = /https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?(\/[^\s"'`<>()[\]{}]*)?/gi;
const TRAILING_PUNCTUATION = /[.,;:!?]+$/;

/// The last localhost, 127.0.0.1 or ::1 URL in the text, or null.
export function findLatestLocalUrl(text: string): string | null {
  const matches = stripAnsi(text).match(LOCAL_URL);
  if (!matches || matches.length === 0) return null;
  const last = matches[matches.length - 1].replace(TRAILING_PUNCTUATION, "");
  try {
    return new URL(last).href;
  } catch {
    return null;
  }
}
