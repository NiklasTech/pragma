use std::collections::HashMap;
use std::io::Read;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use futures_util::TryStreamExt;
use sqlx::sqlite::{
    SqliteArguments, SqliteConnectOptions, SqliteConnection, SqlitePool, SqlitePoolOptions,
    SqliteRow,
};
use sqlx::{
    AssertSqlSafe, Column as _, ConnectOptions, Connection, Either, Executor, Row, SqlSafeStr,
    Statement, TypeInfo, ValueRef,
};
use tokio::sync::Mutex;

use super::{
    Cell, Column, Filter, FilterOp, ForeignKey, Index, Page, PageRequest, Schema, StatementResult,
    Table, TableDetails, TableKind, MAX_ROWS,
};
use crate::modules::fs::validate_path;

const HEADER: &[u8; 16] = b"SQLite format 3\0";
const BUSY_TIMEOUT: Duration = Duration::from_secs(5);
/// How many steps of SQLite's machine pass between two looks at the cancel flag.
const STEPS_PER_CANCEL_CHECK: i32 = 10_000;

struct Console {
    connection: Mutex<SqliteConnection>,
    canceled: Arc<AtomicBool>,
}

pub struct Sqlite {
    options: SqliteConnectOptions,
    pool: SqlitePool,
    consoles: Mutex<HashMap<String, Arc<Console>>>,
}

fn message(error: sqlx::Error) -> String {
    match error {
        sqlx::Error::Database(error) => error.message().to_string(),
        error => error.to_string(),
    }
}

fn quote(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}

pub(super) fn check_file(path: &Path) -> Result<(), String> {
    if !path.is_file() {
        return Err(format!("There is no file at {}", path.display()));
    }
    let mut header = Vec::with_capacity(HEADER.len());
    std::fs::File::open(path)
        .and_then(|file| file.take(HEADER.len() as u64).read_to_end(&mut header))
        .map_err(|error| format!("Cannot read {}: {error}", path.display()))?;
    // A file without content is a database nothing was written to yet.
    if header.is_empty() || header == HEADER {
        Ok(())
    } else {
        Err("This file is not a SQLite database, or it is encrypted.".into())
    }
}

fn cell(row: &SqliteRow, index: usize) -> Result<Cell, sqlx::Error> {
    let value = row.try_get_raw(index)?;
    if value.is_null() {
        return Ok(Cell::Null);
    }
    let kind = value.type_info().name().to_string();
    Ok(match kind.as_str() {
        "INTEGER" => Cell::integer(row.try_get_unchecked(index)?),
        "REAL" => Cell::real(row.try_get_unchecked(index)?),
        "TEXT" => {
            let bytes: Vec<u8> = row.try_get_unchecked(index)?;
            Cell::text(String::from_utf8_lossy(&bytes).into_owned())
        }
        _ => Cell::blob(row.try_get_unchecked(index)?),
    })
}

fn cells(row: &SqliteRow) -> Result<Vec<Cell>, sqlx::Error> {
    (0..row.len()).map(|index| cell(row, index)).collect()
}

/// SQLite reports the count of the last change for every statement, so only changes show it.
fn changes_rows(sql: &str) -> bool {
    let word: String = sql
        .trim_start()
        .chars()
        .take_while(char::is_ascii_alphabetic)
        .collect();
    ["insert", "update", "delete", "replace", "with"]
        .iter()
        .any(|keyword| word.eq_ignore_ascii_case(keyword))
}

/// Builds the WHERE part; values are returned for binding, never written into the SQL.
fn conditions(columns: &[Column], filters: &[Filter]) -> Result<(String, Vec<String>), String> {
    let mut parts = Vec::new();
    let mut values = Vec::new();
    for filter in filters {
        known(columns, &filter.column)?;
        let column = quote(&filter.column);
        let compare = |operator: &str| format!("{column} {operator} ?");
        let escaped = || {
            filter
                .value
                .replace('\\', "\\\\")
                .replace('%', "\\%")
                .replace('_', "\\_")
        };
        let (part, value) = match filter.op {
            FilterOp::Equals => (compare("="), Some(filter.value.clone())),
            FilterOp::NotEquals => (compare("IS NOT"), Some(filter.value.clone())),
            FilterOp::Greater => (compare(">"), Some(filter.value.clone())),
            FilterOp::GreaterOrEqual => (compare(">="), Some(filter.value.clone())),
            FilterOp::Less => (compare("<"), Some(filter.value.clone())),
            FilterOp::LessOrEqual => (compare("<="), Some(filter.value.clone())),
            FilterOp::Contains => (
                format!("{column} LIKE ? ESCAPE '\\'"),
                Some(format!("%{}%", escaped())),
            ),
            FilterOp::StartsWith => (
                format!("{column} LIKE ? ESCAPE '\\'"),
                Some(format!("{}%", escaped())),
            ),
            FilterOp::IsNull => (format!("{column} IS NULL"), None),
            FilterOp::IsNotNull => (format!("{column} IS NOT NULL"), None),
        };
        parts.push(part);
        values.extend(value);
    }
    if parts.is_empty() {
        return Ok((String::new(), values));
    }
    Ok((format!(" WHERE {}", parts.join(" AND ")), values))
}

fn known(columns: &[Column], name: &str) -> Result<(), String> {
    if columns.iter().any(|column| column.name == name) {
        Ok(())
    } else {
        Err(format!("There is no column named {name}"))
    }
}

fn bind(values: Vec<String>) -> Result<SqliteArguments, String> {
    use sqlx::Arguments;
    let mut arguments = SqliteArguments::default();
    for value in values {
        arguments.add(value).map_err(|error| error.to_string())?;
    }
    Ok(arguments)
}

impl Sqlite {
    pub async fn open(path: &str, read_only: bool) -> Result<Self, String> {
        let path = validate_path(path)?;
        check_file(path)?;
        let options = SqliteConnectOptions::new()
            .filename(path)
            .create_if_missing(false)
            .read_only(read_only)
            .busy_timeout(BUSY_TIMEOUT)
            .disable_statement_logging();
        let pool = SqlitePoolOptions::new()
            .max_connections(4)
            .idle_timeout(Duration::from_secs(60))
            .connect_with(options.clone())
            .await
            .map_err(message)?;
        Ok(Self {
            options,
            pool,
            consoles: Mutex::default(),
        })
    }

    pub async fn close(&self) {
        for console in self.consoles.lock().await.drain() {
            console.1.canceled.store(true, Ordering::Relaxed);
        }
        self.pool.close().await;
    }

    /// Also reads the list of tables, which fails for damaged files.
    pub async fn version(&self) -> Result<String, String> {
        sqlx::query_scalar("SELECT sqlite_version() FROM (SELECT count(*) FROM sqlite_master)")
            .fetch_one(&self.pool)
            .await
            .map_err(message)
    }

    pub async fn schemas(&self) -> Result<Vec<Schema>, String> {
        let names: Vec<(String, String)> = sqlx::query_as(
            "SELECT name, type FROM pragma_table_list \
             WHERE schema = 'main' AND type <> 'shadow' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' \
             ORDER BY name COLLATE NOCASE",
        )
        .fetch_all(&self.pool)
        .await
        .map_err(message)?;
        let mut tables = Vec::with_capacity(names.len());
        for (name, kind) in names {
            // A view whose table is gone cannot be described, but the rest still can.
            let columns = self.columns(&name).await.unwrap_or_default();
            let kind = match kind.as_str() {
                "view" => TableKind::View,
                _ => TableKind::Table,
            };
            tables.push(Table {
                name,
                kind,
                columns,
            });
        }
        Ok(vec![Schema {
            name: "main".into(),
            tables,
        }])
    }

    async fn columns(&self, table: &str) -> Result<Vec<Column>, String> {
        let rows = sqlx::query(
            "SELECT name, type, \"notnull\", dflt_value, pk, hidden \
             FROM pragma_table_xinfo(?) WHERE hidden <> 1 ORDER BY cid",
        )
        .bind(table)
        .fetch_all(&self.pool)
        .await
        .map_err(message)?;
        rows.iter()
            .map(|row| {
                let primary_key: i64 = row.try_get("pk")?;
                Ok(Column {
                    name: row.try_get("name")?,
                    data_type: row.try_get("type")?,
                    nullable: row.try_get::<i64, _>("notnull")? == 0 && primary_key == 0,
                    primary_key: u32::try_from(primary_key).ok().filter(|key| *key > 0),
                    default_value: row.try_get("dflt_value")?,
                    generated: row.try_get::<i64, _>("hidden")? > 1,
                })
            })
            .collect::<Result<_, sqlx::Error>>()
            .map_err(message)
    }

    /// The columns of a table that exists; its name can then be used in SQL.
    async fn existing(&self, table: &str) -> Result<Vec<Column>, String> {
        let columns = self.columns(table).await?;
        if columns.is_empty() {
            return Err(format!("There is no table named {table}"));
        }
        Ok(columns)
    }

    pub async fn table_details(&self, table: &str) -> Result<TableDetails, String> {
        self.existing(table).await?;
        let mut indexes = Vec::new();
        let found: Vec<(String, i64)> =
            sqlx::query_as("SELECT name, \"unique\" FROM pragma_index_list(?) ORDER BY name")
                .bind(table)
                .fetch_all(&self.pool)
                .await
                .map_err(message)?;
        for (name, unique) in found {
            let columns: Vec<(Option<String>,)> =
                sqlx::query_as("SELECT name FROM pragma_index_info(?) ORDER BY seqno")
                    .bind(&name)
                    .fetch_all(&self.pool)
                    .await
                    .map_err(message)?;
            indexes.push(Index {
                name,
                unique: unique != 0,
                columns: columns
                    .into_iter()
                    .map(|(column,)| column.unwrap_or_else(|| "(expression)".into()))
                    .collect(),
            });
        }

        type KeyRow = (i64, String, String, Option<String>, String, String);
        let key_rows: Vec<KeyRow> = sqlx::query_as(
            "SELECT id, \"table\", \"from\", \"to\", on_update, on_delete \
             FROM pragma_foreign_key_list(?) ORDER BY id, seq",
        )
        .bind(table)
        .fetch_all(&self.pool)
        .await
        .map_err(message)?;
        let mut foreign_keys: Vec<(i64, ForeignKey)> = Vec::new();
        for (id, target_table, from, to, on_update, on_delete) in key_rows {
            if foreign_keys.last().map(|(last, _)| *last) != Some(id) {
                foreign_keys.push((
                    id,
                    ForeignKey {
                        columns: Vec::new(),
                        target_table,
                        target_columns: Vec::new(),
                        on_update,
                        on_delete,
                    },
                ));
            }
            if let Some((_, key)) = foreign_keys.last_mut() {
                key.columns.push(from);
                key.target_columns.extend(to);
            }
        }

        let ddl: Vec<(String,)> = sqlx::query_as(
            "SELECT sql FROM sqlite_master WHERE tbl_name = ? COLLATE NOCASE AND sql IS NOT NULL \
             ORDER BY type NOT IN ('table', 'view'), type, name",
        )
        .bind(table)
        .fetch_all(&self.pool)
        .await
        .map_err(message)?;

        Ok(TableDetails {
            indexes,
            foreign_keys: foreign_keys.into_iter().map(|(_, key)| key).collect(),
            ddl: ddl
                .into_iter()
                .map(|(sql,)| format!("{sql};"))
                .collect::<Vec<_>>()
                .join("\n\n"),
        })
    }

    pub async fn rows(&self, table: &str, request: PageRequest) -> Result<Page, String> {
        let columns = self.existing(table).await?;
        let limit = request.limit.clamp(1, MAX_ROWS);
        let (filter, values) = conditions(&columns, &request.filters)?;
        let mut order = Vec::new();
        for sort in &request.sort {
            known(&columns, &sort.column)?;
            let direction = if sort.descending { "DESC" } else { "ASC" };
            order.push(format!("{} {direction}", quote(&sort.column)));
        }
        let order = if order.is_empty() {
            String::new()
        } else {
            format!(" ORDER BY {}", order.join(", "))
        };
        let names: Vec<String> = columns.into_iter().map(|column| column.name).collect();
        let selected: Vec<String> = names.iter().map(|name| quote(name)).collect();
        // One row more than asked for tells whether there is another page.
        let sql = format!(
            "SELECT {} FROM {}{filter}{order} LIMIT {} OFFSET {}",
            selected.join(", "),
            quote(table),
            limit + 1,
            request.offset
        );
        let started = Instant::now();
        let found = sqlx::query_with(AssertSqlSafe(sql), bind(values)?)
            .fetch_all(&self.pool)
            .await
            .map_err(message)?;
        let rows = found
            .iter()
            .take(limit)
            .map(cells)
            .collect::<Result<_, _>>()
            .map_err(message)?;
        Ok(Page {
            columns: names,
            rows,
            has_more: found.len() > limit,
            duration_ms: started.elapsed().as_secs_f64() * 1000.0,
        })
    }

    pub async fn count(&self, table: &str, filters: &[Filter]) -> Result<u64, String> {
        let columns = self.existing(table).await?;
        let (filter, values) = conditions(&columns, filters)?;
        let sql = format!("SELECT count(*) FROM {}{filter}", quote(table));
        let count: i64 = sqlx::query_scalar_with(AssertSqlSafe(sql), bind(values)?)
            .fetch_one(&self.pool)
            .await
            .map_err(message)?;
        Ok(u64::try_from(count).unwrap_or_default())
    }

    async fn console(&self, id: &str) -> Result<Arc<Console>, String> {
        let mut consoles = self.consoles.lock().await;
        if let Some(console) = consoles.get(id) {
            return Ok(console.clone());
        }
        let mut connection = self.options.connect().await.map_err(message)?;
        let canceled = Arc::new(AtomicBool::new(false));
        let flag = canceled.clone();
        connection
            .lock_handle()
            .await
            .map_err(message)?
            .set_progress_handler(STEPS_PER_CANCEL_CHECK, move || {
                !flag.load(Ordering::Relaxed)
            });
        let console = Arc::new(Console {
            connection: Mutex::new(connection),
            canceled,
        });
        consoles.insert(id.to_string(), console.clone());
        Ok(console)
    }

    pub async fn run(
        &self,
        console: &str,
        statements: &[String],
        limit: usize,
    ) -> Result<Vec<StatementResult>, String> {
        let console = self.console(console).await?;
        let mut connection = console
            .connection
            .try_lock()
            .map_err(|_| "A query is still running here.".to_string())?;
        console.canceled.store(false, Ordering::Relaxed);
        let mut results = Vec::new();
        for sql in statements {
            let started = Instant::now();
            let mut result = StatementResult::default();
            let outcome = run_statement(&mut connection, sql, limit, &mut result).await;
            result.duration_ms = started.elapsed().as_secs_f64() * 1000.0;
            result.error = outcome.err().map(|error| {
                if console.canceled.load(Ordering::Relaxed) {
                    "Canceled".to_string()
                } else {
                    message(error)
                }
            });
            let failed = result.error.is_some();
            results.push(result);
            if failed {
                break;
            }
        }
        Ok(results)
    }

    pub async fn cancel(&self, console: &str) {
        if let Some(console) = self.consoles.lock().await.get(console) {
            console.canceled.store(true, Ordering::Relaxed);
        }
    }

    pub async fn close_console(&self, id: &str) {
        let removed = self.consoles.lock().await.remove(id);
        let Some(console) = removed else { return };
        console.canceled.store(true, Ordering::Relaxed);
        if let Some(console) = Arc::into_inner(console) {
            let _ = console.connection.into_inner().close().await;
        }
    }
}

async fn run_statement(
    connection: &mut SqliteConnection,
    sql: &str,
    limit: usize,
    result: &mut StatementResult,
) -> Result<(), sqlx::Error> {
    // The columns come from the statement itself, so an empty result still shows its header.
    let prepared = (&mut *connection)
        .prepare(AssertSqlSafe(sql.to_string()).into_sql_str())
        .await?;
    result.columns = prepared
        .columns()
        .iter()
        .map(|column| column.name().to_string())
        .collect();
    let mut stream = sqlx::raw_sql(AssertSqlSafe(sql.to_string())).fetch_many(&mut *connection);
    while let Some(step) = stream.try_next().await? {
        match step {
            Either::Left(done) => {
                if changes_rows(sql) && result.columns.is_empty() {
                    result.affected = Some(done.rows_affected());
                }
            }
            Either::Right(_) if result.rows.len() == limit => {
                result.truncated = true;
                break;
            }
            Either::Right(row) => result.rows.push(cells(&row)?),
        }
    }
    Ok(())
}
