// Named imports let the bundler drop the manifest parts the explorer never reads.
import { file, fileExtensions, fileNames } from "material-icon-theme/dist/material-icons.json";

const BASE_PATH = "/icons/material-icon-theme";

interface MaterialIconTheme {
  file?: string;
  fileNames?: Record<string, string>;
  fileExtensions?: Record<string, string>;
}

const theme: MaterialIconTheme = { file, fileNames, fileExtensions };

export function getFileIconPath(name: string): string {
  const lowerName = name.toLowerCase();
  const fileNameIcon = theme.fileNames?.[lowerName];
  if (fileNameIcon) {
    return `${BASE_PATH}/${fileNameIcon}.svg`;
  }

  // Longest extension first, so "x.d.ts" gets the declaration icon before the plain "ts" one.
  for (let dot = lowerName.indexOf("."); dot !== -1; dot = lowerName.indexOf(".", dot + 1)) {
    const extIcon = theme.fileExtensions?.[lowerName.slice(dot + 1)];
    if (extIcon) {
      return `${BASE_PATH}/${extIcon}.svg`;
    }
  }

  const defaultIcon = theme.file ?? "file";
  return `${BASE_PATH}/${defaultIcon}.svg`;
}
