import type { CsvImport, CsvPreview, DatabaseColumn } from "./types";

const plain = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** A header names columns, so a file has one when its first row names at least one of them. */
export function looksLikeHeader(preview: CsvPreview, columns: DatabaseColumn[]): boolean {
  const names = new Set(columns.map((column) => plain(column.name)));
  return (preview.rows[0] ?? []).some((field) => names.has(plain(field)));
}

/**
 * Which field goes into which column: by name with a header, by position without one. Computed
 * columns are left out, as the database fills them.
 */
export function guessFields(
  preview: CsvPreview,
  columns: DatabaseColumn[],
  hasHeader: boolean,
): Record<string, number> {
  const header = preview.rows[0] ?? [];
  const fields: Record<string, number> = {};
  columns
    .filter((column) => !column.generated)
    .forEach((column, index) => {
      const field = hasHeader
        ? header.findIndex((name) => plain(name) === plain(column.name))
        : index < header.length
          ? index
          : -1;
      if (field !== -1) fields[column.name] = field;
    });
  return fields;
}

/** Columns that need a value and get none from the file. */
export function missingColumns(
  columns: DatabaseColumn[],
  fields: Record<string, number>,
): string[] {
  return columns
    .filter(
      (column) =>
        !column.nullable &&
        column.defaultValue === null &&
        !column.generated &&
        // Keys are usually numbered by the database.
        column.primaryKey === null &&
        !(column.name in fields),
    )
    .map((column) => column.name);
}

export function toImport(
  path: string,
  preview: CsvPreview,
  fields: Record<string, number>,
  options: Pick<CsvImport, "hasHeader" | "emptyAsNull">,
): CsvImport {
  return {
    path,
    delimiter: preview.delimiter,
    ...options,
    fields: Object.entries(fields).map(([column, field]) => ({ column, field })),
  };
}
