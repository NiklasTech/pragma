import { useLayoutEffect } from "react";
import dark from "github-markdown-css/github-markdown-dark.css?inline";
import light from "github-markdown-css/github-markdown-light.css?inline";

import extra from "./githubExtra.css?inline";

/** GitHub's stylesheet for a white page, for exported documents. */
export const GITHUB_LIGHT_CSS = `${light}\n${extra}`;

let sheet: CSSStyleSheet | null = null;

/**
 * Styles `.markdown-body` like github.com. GitHub's light and dark sheets share their selectors,
 * so only the one for the app's current mode is in place.
 */
export function useGithubStyles(mode: "light" | "dark"): void {
  useLayoutEffect(() => {
    if (!sheet) {
      sheet = new CSSStyleSheet();
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    }
    sheet.replaceSync(`${mode === "dark" ? dark : light}\n${extra}`);
  }, [mode]);
}
