import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { toast } from "sonner";

import { copyToClipboard } from "@/shared/lib/clipboard";
import { errorText } from "@/shared/lib/errorText";

import { previewUrlToPath, relativePath } from "../previewUrl";
import { pageHtml } from "./exportPage";
import { GITHUB_LIGHT_CSS } from "./useGithubStyles";
import { loadMermaid } from "./usePreviewPlugins";

export interface ExportSource {
  article: HTMLElement;
  path: string;
  documentUrl: string | null;
}

/** A copy of the rendered document without the app's controls. */
async function cleanCopy(source: ExportSource): Promise<HTMLElement> {
  const body = source.article.querySelector(".markdown-body") ?? source.article;
  const copy = body.cloneNode(true) as HTMLElement;
  // KaTeX needs its own fonts; browsers draw the MathML it carries along without them.
  for (const formula of copy.querySelectorAll(".katex")) {
    const math = formula.querySelector("math");
    if (math) formula.replaceWith(math);
  }
  restoreLinks(copy, source);
  await drawDiagrams(copy);
  for (const control of copy.querySelectorAll("button")) control.remove();
  for (const node of copy.querySelectorAll<HTMLElement>("[data-line]")) delete node.dataset.line;
  return copy;
}

/**
 * Draws the diagrams again for a white page. The preview draws them only once they scroll into
 * view, so the ones further down may not exist yet.
 */
async function drawDiagrams(copy: HTMLElement): Promise<void> {
  const blocks = [...copy.querySelectorAll<HTMLElement>("[data-mermaid-source]")];
  if (blocks.length === 0) return;
  const mermaid = (await loadMermaid()).getMermaid({ theme: "default" });
  for (const [index, block] of blocks.entries()) {
    const source = block.dataset.mermaidSource ?? "";
    const figure = document.createElement("figure");
    try {
      figure.innerHTML = (await mermaid.render(`export-diagram-${index}`, source)).svg;
    } catch {
      const pre = document.createElement("pre");
      pre.textContent = source;
      figure.append(pre);
    }
    block.replaceWith(figure);
  }
}

/** Links to neighboring files pointed at the preview server; in a file they are relative again. */
function restoreLinks(copy: HTMLElement, { path, documentUrl }: ExportSource): void {
  for (const link of copy.querySelectorAll("a")) {
    const file = previewUrlToPath(link.href, documentUrl, path);
    if (file && !link.getAttribute("href")?.startsWith("#")) {
      link.setAttribute("href", relativePath(path, file) + new URL(link.href).hash);
    }
  }
}

/** Local images travel inside the page, so it can be moved or sent on its own. */
async function embedImages(copy: HTMLElement, { path, documentUrl }: ExportSource): Promise<void> {
  await Promise.all(
    [...copy.querySelectorAll("img")].map(async (image) => {
      const file = previewUrlToPath(image.src, documentUrl, path);
      if (!file) return;
      const preview = await invoke<{ dataUrl: string | null }>("read_file_preview", {
        path: file,
      }).catch(() => null);
      if (preview?.dataUrl) image.src = preview.dataUrl;
    }),
  );
}

function titleOf(source: ExportSource): string {
  const heading = source.article.querySelector("h1")?.textContent?.trim();
  return heading || (source.path.split(/[\\/]/).pop() ?? "Document");
}

export async function exportHtml(source: ExportSource, print: boolean): Promise<string> {
  const copy = await cleanCopy(source);
  await embedImages(copy, source);
  return pageHtml(titleOf(source), copy.innerHTML, GITHUB_LIGHT_CSS, print);
}

export async function copyAsHtml(source: ExportSource): Promise<void> {
  try {
    await copyToClipboard((await cleanCopy(source)).innerHTML);
    toast.success("Copied as HTML");
  } catch (err) {
    toast.error(`Could not copy the document: ${errorText(err)}`);
  }
}

export async function saveAsHtml(source: ExportSource): Promise<void> {
  try {
    const path = await save({
      defaultPath: source.path.replace(/\.[^.\\/]+$/, "") + ".html",
      filters: [{ name: "HTML", extensions: ["html"] }],
    });
    if (!path) return;
    await invoke("write_text_file", { path, content: await exportHtml(source, false) });
    toast.success("Exported as HTML");
  } catch (err) {
    toast.error(`Could not export the document: ${errorText(err)}`);
  }
}

/** Opens the page in the browser with its print dialog, which also saves PDFs on every system. */
export async function printInBrowser(source: ExportSource): Promise<void> {
  try {
    const url = await invoke<string>("preview_document", {
      html: await exportHtml(source, true),
    });
    await invoke("open_external_url", { url });
  } catch (err) {
    toast.error(`Could not print the document: ${errorText(err)}`);
  }
}
