import { invoke } from "@tauri-apps/api/core";

import type {
  Assignment,
  Change,
  DatabaseConnection,
  DatabaseSchema,
  Filter,
  FoundServer,
  PageRequest,
  StatementResult,
  TableDetails,
  TablePage,
} from "./types";

export const databaseApi = {
  connect: (connection: DatabaseConnection) =>
    invoke<{ version: string }>("database_connect", {
      connectionId: connection.id,
      spec: connection.target,
    }),
  /** Without a password, the one in the keychain is used. */
  test: (connection: DatabaseConnection, password: string | null) =>
    invoke<{ version: string }>("database_test", {
      connectionId: connection.id,
      spec: connection.target,
      password,
    }),
  /** Saves the password in the system keychain; null removes it. */
  setPassword: (connectionId: string, password: string | null) =>
    invoke<void>("database_set_password", { connectionId, password }),
  disconnect: (connectionId: string) => invoke<void>("database_disconnect", { connectionId }),
  schemas: (connectionId: string) => invoke<DatabaseSchema[]>("database_schemas", { connectionId }),
  tableDetails: (connectionId: string, schema: string, table: string) =>
    invoke<TableDetails>("database_table_details", { connectionId, schema, table }),
  rows: (connectionId: string, schema: string, table: string, request: PageRequest) =>
    invoke<TablePage>("database_rows", { connectionId, schema, table, request }),
  count: (connectionId: string, schema: string, table: string, filters: Filter[]) =>
    invoke<number>("database_count", { connectionId, schema, table, filters }),
  /** The statements `applyChanges` would run. */
  previewChanges: (connectionId: string, schema: string, table: string, changes: Change[]) =>
    invoke<string[]>("database_preview_changes", { connectionId, schema, table, changes }),
  /** Saves all changes or none. */
  applyChanges: (connectionId: string, schema: string, table: string, changes: Change[]) =>
    invoke<void>("database_apply_changes", { connectionId, schema, table, changes }),
  /** A text value in full, for cells that hold only its start. */
  value: (connectionId: string, schema: string, table: string, key: Assignment[], column: string) =>
    invoke<string | null>("database_value", { connectionId, schema, table, key, column }),
  run: (connectionId: string, consoleId: string, statements: string[], limit: number) =>
    invoke<StatementResult[]>("database_run", { connectionId, consoleId, statements, limit }),
  cancel: (connectionId: string, consoleId: string) =>
    invoke<void>("database_cancel", { connectionId, consoleId }),
  closeConsole: (connectionId: string, consoleId: string) =>
    invoke<void>("database_close_console", { connectionId, consoleId }),
  findServers: (rootPath: string) => invoke<FoundServer[]>("database_find_servers", { rootPath }),
  /** Takes the password of a found server into the keychain; it never reaches the window. */
  adoptPassword: (connectionId: string, rootPath: string, foundId: string) =>
    invoke<void>("database_adopt_password", { connectionId, rootPath, foundId }),
  findFiles: (rootPath: string) => invoke<string[]>("database_find_files", { rootPath }),
};
