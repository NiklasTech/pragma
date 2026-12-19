export interface SqliteTarget {
  engine: "sqlite";
  path: string;
  readOnly: boolean;
}

/** A database of a project. Kept on this computer, never in project files. */
export interface DatabaseConnection {
  id: string;
  name: string;
  /** The project it belongs to. */
  rootPath: string;
  target: SqliteTarget;
}

export interface DatabaseColumn {
  name: string;
  dataType: string;
  nullable: boolean;
  /** Position in the primary key, from 1. */
  primaryKey: number | null;
  defaultValue: string | null;
  generated: boolean;
}

export interface DatabaseTable {
  name: string;
  kind: "table" | "view";
  columns: DatabaseColumn[];
}

export interface DatabaseSchema {
  name: string;
  tables: DatabaseTable[];
}

export interface TableDetails {
  indexes: { name: string; unique: boolean; columns: string[] }[];
  foreignKeys: {
    columns: string[];
    targetTable: string;
    targetColumns: string[];
    onUpdate: string;
    onDelete: string;
  }[];
  ddl: string;
}

/** Binary data, or text too long to send whole. */
export interface PartialCell {
  kind: "text" | "blob";
  /** The start of the text, or the first bytes as hex. */
  preview: string;
  /** In bytes. */
  size: number;
}

export type Cell = null | number | string | PartialCell;

export interface SortBy {
  column: string;
  descending: boolean;
}

export type FilterOp =
  | "equals"
  | "notEquals"
  | "contains"
  | "startsWith"
  | "greater"
  | "greaterOrEqual"
  | "less"
  | "lessOrEqual"
  | "isNull"
  | "isNotNull";

export interface Filter {
  column: string;
  op: FilterOp;
  value: string;
}

export interface PageRequest {
  offset: number;
  limit: number;
  sort: SortBy[];
  filters: Filter[];
}

export interface TablePage {
  columns: string[];
  rows: Cell[][];
  hasMore: boolean;
  durationMs: number;
}

export interface StatementResult {
  /** Empty when the statement returns no table. */
  columns: string[];
  rows: Cell[][];
  truncated: boolean;
  affected: number | null;
  durationMs: number;
  error: string | null;
}
