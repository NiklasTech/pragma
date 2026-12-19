export interface SqliteTarget {
  engine: "sqlite";
  path: string;
  readOnly: boolean;
}

/** How the connection to a server is encrypted; see `Tls` in the Rust module. */
export type TlsMode = "off" | "prefer" | "require" | "verify";

/** A server without its password, which stays in the system keychain. */
export interface ServerTarget {
  engine: "postgres" | "mysql";
  host: string;
  port: number;
  user: string;
  /** Empty for the server's default. */
  database: string;
  tls: TlsMode;
  readOnly: boolean;
}

export type DatabaseTarget = SqliteTarget | ServerTarget;
export type DatabaseEngine = DatabaseTarget["engine"];

/** A database of a project. Kept on this computer, never in project files. */
export interface DatabaseConnection {
  id: string;
  name: string;
  /** The project it belongs to. */
  rootPath: string;
  target: DatabaseTarget;
  /** Agents can neither see nor use it. */
  hiddenFromAgents?: boolean;
}

/** A server found in the project's `.env` files or in a running container, without its password. */
export interface FoundServer {
  id: string;
  name: string;
  /** "Docker", or the file it was found in. */
  source: string;
  engine: ServerTarget["engine"];
  spec: Omit<ServerTarget, "engine">;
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
    targetSchema: string;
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

/** A column with a value; null is NULL. */
export interface Assignment {
  column: string;
  value: string | null;
}

/** One edit of a table, see `edits.rs`. */
export type Change =
  | { kind: "update"; key: Assignment[]; set: Assignment[] }
  | { kind: "insert"; values: Assignment[] }
  | { kind: "delete"; key: Assignment[] };

export interface TablePage {
  columns: string[];
  rows: Cell[][];
  hasMore: boolean;
  durationMs: number;
}

export type ExportFormat = "csv" | "json" | "sql";

export interface CsvPreview {
  delimiter: string;
  /** The first rows, the header among them if the file has one. */
  rows: string[][];
  hasMore: boolean;
}

export interface CsvImport {
  path: string;
  delimiter: string;
  hasHeader: boolean;
  /** Empty fields become NULL instead of empty text. */
  emptyAsNull: boolean;
  fields: { column: string; field: number }[];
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
