import { save } from "@tauri-apps/plugin-dialog";
import { toast } from "sonner";

import { errorText } from "@/shared/lib/errorText";

import type { ExportFormat } from "./types";

export const EXPORT_FORMATS: { value: ExportFormat; label: string }[] = [
  { value: "csv", label: "CSV" },
  { value: "json", label: "JSON" },
  { value: "sql", label: "SQL INSERT statements" },
];

/** A table name as part of a file name. */
export function fileName(name: string, format: ExportFormat): string {
  const plain = name.replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/^-+|-+$/g, "");
  return `${plain || "export"}.${format}`;
}

/** Asks where to save and has `write` fill the file; says how it went. */
export async function exportRows(
  name: string,
  format: ExportFormat,
  write: (path: string) => Promise<number>,
): Promise<void> {
  try {
    const path = await save({
      title: "Export rows",
      defaultPath: fileName(name, format),
      filters: [{ name: format.toUpperCase(), extensions: [format] }],
    });
    if (!path) return;
    const id = toast.loading("Exporting");
    try {
      const rows = await write(path);
      toast.success(`Exported ${rows.toLocaleString("en-US")} ${rows === 1 ? "row" : "rows"}`, {
        id,
      });
    } catch (error) {
      toast.error(errorText(error), { id });
    }
  } catch (error) {
    toast.error(errorText(error));
  }
}
