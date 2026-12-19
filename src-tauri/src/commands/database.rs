use crate::modules::database::{
    self, Assignment, Change, ConnectionInfo, ConnectionSpec, CsvImport, CsvPreview, ExportFormat,
    Filter, FoundServer, Page, PageRequest, Schema, StatementResult, TableDetails,
};

#[tauri::command]
pub async fn database_connect(
    connection_id: String,
    spec: ConnectionSpec,
) -> Result<ConnectionInfo, String> {
    database::connect(&connection_id, spec).await
}

#[tauri::command]
pub async fn database_test(
    connection_id: String,
    spec: ConnectionSpec,
    password: Option<String>,
) -> Result<ConnectionInfo, String> {
    database::test(&connection_id, spec, password).await
}

/// Saves a server's password in the keychain, or removes it when there is none.
#[tauri::command(async)]
pub fn database_set_password(
    connection_id: String,
    password: Option<String>,
) -> Result<(), String> {
    database::set_password(&connection_id, password.as_deref())
}

#[tauri::command]
pub async fn database_disconnect(connection_id: String) -> Result<(), String> {
    database::disconnect(&connection_id).await;
    Ok(())
}

#[tauri::command]
pub async fn database_schemas(connection_id: String) -> Result<Vec<Schema>, String> {
    database::schemas(&connection_id).await
}

#[tauri::command]
pub async fn database_table_details(
    connection_id: String,
    schema: String,
    table: String,
) -> Result<TableDetails, String> {
    database::table_details(&connection_id, &schema, &table).await
}

#[tauri::command]
pub async fn database_rows(
    connection_id: String,
    schema: String,
    table: String,
    request: PageRequest,
) -> Result<Page, String> {
    database::rows(&connection_id, &schema, &table, request).await
}

#[tauri::command]
pub async fn database_count(
    connection_id: String,
    schema: String,
    table: String,
    filters: Vec<Filter>,
) -> Result<u64, String> {
    database::count(&connection_id, &schema, &table, &filters).await
}

#[tauri::command]
pub async fn database_preview_changes(
    connection_id: String,
    schema: String,
    table: String,
    changes: Vec<Change>,
) -> Result<Vec<String>, String> {
    database::preview(&connection_id, &schema, &table, &changes).await
}

#[tauri::command]
pub async fn database_apply_changes(
    connection_id: String,
    schema: String,
    table: String,
    changes: Vec<Change>,
) -> Result<(), String> {
    database::apply(&connection_id, &schema, &table, &changes).await
}

#[tauri::command]
pub async fn database_value(
    connection_id: String,
    schema: String,
    table: String,
    key: Vec<Assignment>,
    column: String,
) -> Result<Option<String>, String> {
    database::value(&connection_id, &schema, &table, &key, &column).await
}

#[tauri::command]
pub async fn database_run(
    connection_id: String,
    console_id: String,
    statements: Vec<String>,
    limit: usize,
) -> Result<Vec<StatementResult>, String> {
    database::run(&connection_id, &console_id, &statements, limit).await
}

#[tauri::command]
pub async fn database_cancel(connection_id: String, console_id: String) -> Result<(), String> {
    database::cancel(&connection_id, &console_id).await
}

#[tauri::command]
pub async fn database_close_console(
    connection_id: String,
    console_id: String,
) -> Result<(), String> {
    database::close_console(&connection_id, &console_id).await;
    Ok(())
}

/// Servers in the project's `.env` files and in running containers, without passwords.
#[tauri::command]
pub async fn database_find_servers(root_path: String) -> Result<Vec<FoundServer>, String> {
    database::servers(&root_path).await
}

/// Saves the password of a found server in the keychain for a connection.
#[tauri::command]
pub async fn database_adopt_password(
    connection_id: String,
    root_path: String,
    found_id: String,
) -> Result<(), String> {
    database::adopt_password(&connection_id, &root_path, &found_id).await
}

#[tauri::command]
pub async fn database_find_files(root_path: String) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || database::sqlite_files(&root_path))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn database_export_table(
    connection_id: String,
    schema: String,
    table: String,
    request: PageRequest,
    format: ExportFormat,
    path: String,
) -> Result<u64, String> {
    database::export_table(&connection_id, &schema, &table, request, format, &path).await
}

#[tauri::command]
pub async fn database_export_query(
    connection_id: String,
    console_id: String,
    sql: String,
    format: ExportFormat,
    path: String,
) -> Result<u64, String> {
    database::export_query(&connection_id, &console_id, &sql, format, &path).await
}

#[tauri::command(async)]
pub fn database_csv_preview(path: String, delimiter: Option<char>) -> Result<CsvPreview, String> {
    database::csv_preview(&path, delimiter)
}

#[tauri::command]
pub async fn database_import_csv(
    connection_id: String,
    schema: String,
    table: String,
    import: CsvImport,
) -> Result<usize, String> {
    database::import_csv(&connection_id, &schema, &table, import).await
}

/// One statement for an agent; the database refuses to change anything while it runs.
#[tauri::command]
pub async fn database_read(
    connection_id: String,
    sql: String,
    limit: usize,
) -> Result<StatementResult, String> {
    database::read(&connection_id, &sql, limit).await
}
