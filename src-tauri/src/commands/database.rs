use crate::modules::database::{
    self, ConnectionInfo, ConnectionSpec, Filter, Page, PageRequest, Schema, StatementResult,
    TableDetails,
};

#[tauri::command]
pub async fn database_connect(
    connection_id: String,
    spec: ConnectionSpec,
) -> Result<ConnectionInfo, String> {
    database::connect(&connection_id, spec).await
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
    table: String,
) -> Result<TableDetails, String> {
    database::table_details(&connection_id, &table).await
}

#[tauri::command]
pub async fn database_rows(
    connection_id: String,
    table: String,
    request: PageRequest,
) -> Result<Page, String> {
    database::rows(&connection_id, &table, request).await
}

#[tauri::command]
pub async fn database_count(
    connection_id: String,
    table: String,
    filters: Vec<Filter>,
) -> Result<u64, String> {
    database::count(&connection_id, &table, &filters).await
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

#[tauri::command]
pub async fn database_find_files(root_path: String) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || database::sqlite_files(&root_path))
        .await
        .map_err(|error| error.to_string())?
}
