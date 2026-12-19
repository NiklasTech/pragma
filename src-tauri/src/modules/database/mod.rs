//! Database viewer: opens databases, describes them, and reads tables and queries in pages.

mod find;
mod sqlite;
mod value;

#[cfg(test)]
mod tests;

use std::collections::HashMap;
use std::sync::{Arc, OnceLock};

use serde::{Deserialize, Serialize};
use tokio::sync::Mutex;

pub use find::sqlite_files;
use sqlite::Sqlite;
pub use value::Cell;

/// The most rows one page or one statement returns.
pub const MAX_ROWS: usize = 10_000;

#[derive(Debug, Clone, Deserialize)]
#[serde(
    tag = "engine",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum ConnectionSpec {
    Sqlite { path: String, read_only: bool },
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionInfo {
    pub version: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum TableKind {
    Table,
    View,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Column {
    pub name: String,
    pub data_type: String,
    pub nullable: bool,
    /// Position in the primary key, from 1.
    pub primary_key: Option<u32>,
    pub default_value: Option<String>,
    pub generated: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Table {
    pub name: String,
    pub kind: TableKind,
    pub columns: Vec<Column>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Schema {
    pub name: String,
    pub tables: Vec<Table>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Index {
    pub name: String,
    pub unique: bool,
    pub columns: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ForeignKey {
    pub columns: Vec<String>,
    pub target_table: String,
    /// Empty when the key points at the target's primary key without naming it.
    pub target_columns: Vec<String>,
    pub on_update: String,
    pub on_delete: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TableDetails {
    pub indexes: Vec<Index>,
    pub foreign_keys: Vec<ForeignKey>,
    pub ddl: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Sort {
    pub column: String,
    pub descending: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FilterOp {
    Equals,
    NotEquals,
    Contains,
    StartsWith,
    Greater,
    GreaterOrEqual,
    Less,
    LessOrEqual,
    IsNull,
    IsNotNull,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Filter {
    pub column: String,
    pub op: FilterOp,
    #[serde(default)]
    pub value: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageRequest {
    pub offset: u64,
    pub limit: usize,
    #[serde(default)]
    pub sort: Vec<Sort>,
    #[serde(default)]
    pub filters: Vec<Filter>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    pub columns: Vec<String>,
    pub rows: Vec<Vec<Cell>>,
    pub has_more: bool,
    pub duration_ms: f64,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatementResult {
    /// Empty when the statement returns no table.
    pub columns: Vec<String>,
    pub rows: Vec<Vec<Cell>>,
    /// There are more rows than were asked for.
    pub truncated: bool,
    pub affected: Option<u64>,
    pub duration_ms: f64,
    pub error: Option<String>,
}

fn connections() -> &'static Mutex<HashMap<String, Arc<Sqlite>>> {
    static CONNECTIONS: OnceLock<Mutex<HashMap<String, Arc<Sqlite>>>> = OnceLock::new();
    CONNECTIONS.get_or_init(Mutex::default)
}

async fn connection(id: &str) -> Result<Arc<Sqlite>, String> {
    connections()
        .lock()
        .await
        .get(id)
        .cloned()
        .ok_or_else(|| "This database is not connected.".to_string())
}

/// Opens a database under `id`. One that was open under the same id is closed first.
pub async fn connect(id: &str, spec: ConnectionSpec) -> Result<ConnectionInfo, String> {
    if id.is_empty() || id.len() > 128 {
        return Err("Invalid connection id".into());
    }
    let ConnectionSpec::Sqlite { path, read_only } = spec;
    let opened = Sqlite::open(&path, read_only).await?;
    let version = opened.version().await?;
    let previous = connections()
        .lock()
        .await
        .insert(id.to_string(), Arc::new(opened));
    if let Some(previous) = previous {
        previous.close().await;
    }
    Ok(ConnectionInfo { version })
}

pub async fn disconnect(id: &str) {
    let removed = connections().lock().await.remove(id);
    if let Some(database) = removed {
        database.close().await;
    }
}

pub async fn schemas(id: &str) -> Result<Vec<Schema>, String> {
    connection(id).await?.schemas().await
}

pub async fn table_details(id: &str, table: &str) -> Result<TableDetails, String> {
    connection(id).await?.table_details(table).await
}

pub async fn rows(id: &str, table: &str, request: PageRequest) -> Result<Page, String> {
    connection(id).await?.rows(table, request).await
}

pub async fn count(id: &str, table: &str, filters: &[Filter]) -> Result<u64, String> {
    connection(id).await?.count(table, filters).await
}

/// Runs statements one after another in a console and stops at the first error. A console keeps
/// its own connection, so transactions and temporary tables last until it is closed.
pub async fn run(
    id: &str,
    console: &str,
    statements: &[String],
    limit: usize,
) -> Result<Vec<StatementResult>, String> {
    if console.is_empty() || console.len() > 128 {
        return Err("Invalid console id".into());
    }
    connection(id)
        .await?
        .run(console, statements, limit.clamp(1, MAX_ROWS))
        .await
}

pub async fn cancel(id: &str, console: &str) -> Result<(), String> {
    connection(id).await?.cancel(console).await;
    Ok(())
}

/// Closes a console; a transaction left open in it is rolled back.
pub async fn close_console(id: &str, console: &str) {
    if let Ok(database) = connection(id).await {
        database.close_console(console).await;
    }
}
