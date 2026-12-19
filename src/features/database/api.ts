import { invoke } from "@tauri-apps/api/core";

import type {
  DatabaseConnection,
  DatabaseSchema,
  Filter,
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
  disconnect: (connectionId: string) => invoke<void>("database_disconnect", { connectionId }),
  schemas: (connectionId: string) => invoke<DatabaseSchema[]>("database_schemas", { connectionId }),
  tableDetails: (connectionId: string, table: string) =>
    invoke<TableDetails>("database_table_details", { connectionId, table }),
  rows: (connectionId: string, table: string, request: PageRequest) =>
    invoke<TablePage>("database_rows", { connectionId, table, request }),
  count: (connectionId: string, table: string, filters: Filter[]) =>
    invoke<number>("database_count", { connectionId, table, filters }),
  run: (connectionId: string, consoleId: string, statements: string[], limit: number) =>
    invoke<StatementResult[]>("database_run", { connectionId, consoleId, statements, limit }),
  cancel: (connectionId: string, consoleId: string) =>
    invoke<void>("database_cancel", { connectionId, consoleId }),
  closeConsole: (connectionId: string, consoleId: string) =>
    invoke<void>("database_close_console", { connectionId, consoleId }),
  findFiles: (rootPath: string) => invoke<string[]>("database_find_files", { rootPath }),
};
