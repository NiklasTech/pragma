function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

const PAGE_CSS = `body { margin: 0; background: #ffffff; }
.markdown-body figure { margin: 0 0 16px; text-align: center; break-inside: avoid; }
@media print {
  .markdown-body { max-width: none; padding: 0; }
  .markdown-body pre { white-space: pre-wrap; }
  .markdown-body * { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
}`;

/** A page that stands on its own: styles inside, no scripts except the print call when asked. */
export function pageHtml(title: string, body: string, css: string, print: boolean): string {
  const script = print ? "\n<script>addEventListener('load', () => print());</script>" : "";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
${css}
${PAGE_CSS}
</style>
</head>
<body>
<article class="markdown-body">
${body}
</article>${script}
</body>
</html>
`;
}
