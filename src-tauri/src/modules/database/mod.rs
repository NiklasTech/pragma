//! Database viewer: opens databases, describes them, and reads tables and queries in pages.

mod consoles;
mod discover;
mod edits;
mod export;
mod filters;
mod find;
mod import;
mod mysql;
mod postgres;
mod rows;
mod secret;
mod sqlite;
mod value;

#[cfg(test)]
mod server_tests;
#[cfg(test)]
mod tests;

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use sqlx::Connection as _;
use tokio::sync::Mutex;

pub use discover::{adopt_password, servers, FoundServer};
pub use edits::{Assignment, Change};
pub use export::ExportFormat;
use export::FileSink;
use filters::Dialect;
pub use find::sqlite_files;
pub use import::{preview as csv_preview, CsvImport, CsvPreview};
use mysql::MySql;
use postgres::Postgres;
pub use secret::set_password;
use sqlite::Sqlite;
pub use value::Cell;

/// The most rows one page or one statement returns.
pub const MAX_ROWS: usize = 10_000;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const IDLE_TIMEOUT: Duration = Duration::from_secs(60);
/// How long a query of an agent may take.
const AGENT_TIME: Duration = Duration::from_secs(30);

#[derive(Debug, Clone, Deserialize)]
#[serde(
    tag = "engine",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum ConnectionSpec {
    Sqlite {
        path: String,
        read_only: bool,
    },
    Postgres(ServerSpec),
    #[serde(rename = "mysql")]
    MySql(ServerSpec),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerSpec {
    pub host: String,
    pub port: u16,
    pub user: String,
    /// Empty for the server's default.
    pub database: String,
    pub tls: Tls,
    pub read_only: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Tls {
    Off,
    /// Encrypted when the server can, without checking who it is.
    Prefer,
    Require,
    /// Encrypted, and the certificate has to belong to the host.
    Verify,
}

impl ServerSpec {
    fn database(&self) -> Option<&str> {
        Some(self.database.as_str()).filter(|name| !name.is_empty())
    }

    fn check(&self) -> Result<(), String> {
        let texts = [&self.host, &self.user, &self.database];
        if self.host.is_empty() || self.user.is_empty() || self.port == 0 {
            return Err("A host, a port and a user are needed.".into());
        }
        if texts
            .iter()
            .any(|text| text.len() > 255 || text.chars().any(char::is_control))
        {
            return Err("The host, user or database name is not valid.".into());
        }
        Ok(())
    }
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
    /// The type without length, as it can be used in a cast.
    #[serde(skip)]
    pub base_type: String,
    /// The engine's short name of the type, such as "int4".
    #[serde(skip)]
    pub type_name: String,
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
    pub target_schema: String,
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

/// An open database. Every engine answers the same questions.
enum Database {
    Sqlite(Sqlite),
    Postgres(Postgres),
    MySql(MySql),
}

/// Asks the engine that is open; all of them have the same methods.
macro_rules! ask {
    ($database:expr, $open:ident => $answer:expr) => {
        match $database {
            Database::Sqlite($open) => $answer,
            Database::Postgres($open) => $answer,
            Database::MySql($open) => $answer,
        }
    };
}

impl Database {
    async fn open(spec: &ConnectionSpec, password: Option<&str>) -> Result<Self, String> {
        match spec {
            ConnectionSpec::Sqlite { path, read_only } => {
                Sqlite::open(path, *read_only).await.map(Self::Sqlite)
            }
            ConnectionSpec::Postgres(server) => {
                server.check()?;
                Postgres::open(server, password).await.map(Self::Postgres)
            }
            ConnectionSpec::MySql(server) => {
                server.check()?;
                MySql::open(server, password).await.map(Self::MySql)
            }
        }
    }

    async fn version(&self) -> Result<String, String> {
        ask!(self, open => open.version().await)
    }

    async fn close(&self) {
        ask!(self, open => open.close().await);
    }
}

/// Connects once on its own: a pool keeps trying a refused address until its time is over and then
/// cannot say why.
async fn reach<O>(options: &O) -> Result<(), String>
where
    O: sqlx::ConnectOptions,
    O::Connection: Sized,
{
    let connected = tokio::time::timeout(CONNECT_TIMEOUT, options.connect())
        .await
        .map_err(|_| message(sqlx::Error::PoolTimedOut))?;
    let _ = connected.map_err(message)?.close().await;
    Ok(())
}

/// What went wrong, in the database's own words and without names of layers in between.
fn message(error: sqlx::Error) -> String {
    match error {
        sqlx::Error::Database(error) => {
            let mut text = error.message().to_string();
            if let Some(error) = error.try_downcast_ref::<sqlx::postgres::PgDatabaseError>() {
                for more in [error.detail(), error.hint()].into_iter().flatten() {
                    text.push('\n');
                    text.push_str(more);
                }
            }
            text
        }
        sqlx::Error::Io(error) => format!("The database cannot be reached: {error}"),
        sqlx::Error::PoolTimedOut => "The database did not answer in time.".into(),
        error => error.to_string(),
    }
}

fn check_id(id: &str) -> Result<(), String> {
    let valid = (1..=128).contains(&id.len())
        && id
            .chars()
            .all(|letter| letter.is_ascii_alphanumeric() || matches!(letter, '-' | '_'));
    if valid {
        Ok(())
    } else {
        Err("Invalid id".into())
    }
}

type Connections = Mutex<HashMap<String, Arc<Database>>>;

fn connections() -> &'static Connections {
    static CONNECTIONS: OnceLock<Connections> = OnceLock::new();
    CONNECTIONS.get_or_init(Mutex::default)
}

async fn connection(id: &str) -> Result<Arc<Database>, String> {
    connections()
        .lock()
        .await
        .get(id)
        .cloned()
        .ok_or_else(|| "This database is not connected.".to_string())
}

/// The saved password of a server; a file has none.
fn saved_password(id: &str, spec: &ConnectionSpec) -> Result<Option<String>, String> {
    match spec {
        ConnectionSpec::Sqlite { .. } => Ok(None),
        ConnectionSpec::Postgres(_) | ConnectionSpec::MySql(_) => secret::password(id),
    }
}

/// Opens a database under `id`. One that was open under the same id is closed first.
pub async fn connect(id: &str, spec: ConnectionSpec) -> Result<ConnectionInfo, String> {
    check_id(id)?;
    let password = saved_password(id, &spec)?;
    connect_with(id, &spec, password.as_deref()).await
}

async fn connect_with(
    id: &str,
    spec: &ConnectionSpec,
    password: Option<&str>,
) -> Result<ConnectionInfo, String> {
    let opened = Database::open(spec, password).await?;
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

/// Tries settings out without keeping the connection. Without a password, the saved one is used.
pub async fn test(
    id: &str,
    spec: ConnectionSpec,
    password: Option<String>,
) -> Result<ConnectionInfo, String> {
    let password = match password {
        Some(password) => Some(password),
        None => saved_password(id, &spec)?,
    };
    let opened = Database::open(&spec, password.as_deref()).await?;
    let version = opened.version().await;
    opened.close().await;
    Ok(ConnectionInfo { version: version? })
}

pub async fn disconnect(id: &str) {
    let removed = connections().lock().await.remove(id);
    if let Some(database) = removed {
        database.close().await;
    }
}

pub async fn schemas(id: &str) -> Result<Vec<Schema>, String> {
    ask!(&*connection(id).await?, open => open.schemas().await)
}

pub async fn table_details(id: &str, schema: &str, table: &str) -> Result<TableDetails, String> {
    ask!(&*connection(id).await?, open => open.table_details(schema, table).await)
}

pub async fn rows(
    id: &str,
    schema: &str,
    table: &str,
    request: PageRequest,
) -> Result<Page, String> {
    ask!(&*connection(id).await?, open => open.rows(schema, table, request).await)
}

pub async fn count(id: &str, schema: &str, table: &str, filters: &[Filter]) -> Result<u64, String> {
    ask!(&*connection(id).await?, open => open.count(schema, table, filters).await)
}

/// The statements that `apply` would run, with their values written out.
pub async fn preview(
    id: &str,
    schema: &str,
    table: &str,
    changes: &[Change],
) -> Result<Vec<String>, String> {
    ask!(&*connection(id).await?, open => open.preview(schema, table, changes).await)
}

/// Saves edits of a table, all of them or none.
pub async fn apply(id: &str, schema: &str, table: &str, changes: &[Change]) -> Result<(), String> {
    ask!(&*connection(id).await?, open => open.apply(schema, table, changes).await)
}

/// One text value in full, for values the grid got only the start of.
pub async fn value(
    id: &str,
    schema: &str,
    table: &str,
    key: &[Assignment],
    column: &str,
) -> Result<Option<String>, String> {
    ask!(&*connection(id).await?, open => open.value(schema, table, key, column).await)
}

impl Database {
    fn dialect(&self) -> Dialect {
        match self {
            Self::Sqlite(_) => Dialect::Sqlite,
            Self::Postgres(_) => Dialect::Postgres,
            Self::MySql(_) => Dialect::MySql,
        }
    }
}

/// Runs one statement for an agent. The database refuses to change anything while it runs.
pub async fn read(id: &str, sql: &str, limit: usize) -> Result<StatementResult, String> {
    if !consoles::may_read(sql) {
        return Err("Only a statement that reads data can run here, such as SELECT.".into());
    }
    let limit = limit.clamp(1, MAX_ROWS);
    ask!(&*connection(id).await?, open => open.read(sql, limit).await)
}

/// A console name no other query has.
fn agent_console() -> String {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    format!("agent-{}", NEXT.fetch_add(1, Ordering::Relaxed))
}

fn too_slow() -> String {
    format!("Stopped after {} seconds.", AGENT_TIME.as_secs())
}

/// Writes the rows of a table to a file, as they are filtered and sorted; returns their number.
pub async fn export_table(
    id: &str,
    schema: &str,
    table: &str,
    request: PageRequest,
    format: ExportFormat,
    path: &str,
) -> Result<u64, String> {
    let database = connection(id).await?;
    let dialect = database.dialect();
    let mut sink = FileSink::create(path, format, dialect, dialect.quote(table))?;
    // A computed column cannot be inserted again.
    let with_generated = format != ExportFormat::Sql;
    ask!(&*database, open => {
        open.read_table(schema, table, &request, with_generated, &mut sink).await
    })?;
    sink.finish()
}

/// Runs a query in a console and writes all its rows to a file; returns their number.
pub async fn export_query(
    id: &str,
    console: &str,
    sql: &str,
    format: ExportFormat,
    path: &str,
) -> Result<u64, String> {
    check_id(console)?;
    if !consoles::only_reads(sql) {
        // Exporting runs the statement again, which must not change the data a second time.
        return Err("Only statements that read data can be exported.".into());
    }
    let database = connection(id).await?;
    let dialect = database.dialect();
    let mut sink = FileSink::create(path, format, dialect, dialect.quote("result"))?;
    ask!(&*database, open => open.read_query(console, sql, &mut sink).await)?;
    sink.finish()
}

/// Inserts the rows of a CSV file into a table, all of them or none; returns their number.
pub async fn import_csv(
    id: &str,
    schema: &str,
    table: &str,
    import: CsvImport,
) -> Result<usize, String> {
    let database = connection(id).await?;
    let names: Vec<String> = import
        .fields
        .iter()
        .map(|item| item.column.clone())
        .collect();
    let rows = tauri::async_runtime::spawn_blocking(move || import::rows(&import))
        .await
        .map_err(|error| error.to_string())??;
    let names: Vec<&str> = names.iter().map(String::as_str).collect();
    ask!(&*database, open => open.insert_rows(schema, table, &names, &rows).await)?;
    Ok(rows.len())
}

/// Runs statements one after another in a console and stops at the first error. A console keeps
/// its own connection, so transactions and temporary tables last until it is closed.
pub async fn run(
    id: &str,
    console: &str,
    statements: &[String],
    limit: usize,
) -> Result<Vec<StatementResult>, String> {
    check_id(console)?;
    let limit = limit.clamp(1, MAX_ROWS);
    ask!(&*connection(id).await?, open => open.run(console, statements, limit).await)
}

pub async fn cancel(id: &str, console: &str) -> Result<(), String> {
    ask!(&*connection(id).await?, open => open.cancel(console).await);
    Ok(())
}

/// Closes a console; a transaction left open in it is rolled back.
pub async fn close_console(id: &str, console: &str) {
    if let Ok(database) = connection(id).await {
        ask!(&*database, open => open.close_console(console).await);
    }
}
