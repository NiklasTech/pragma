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

use super::consoles::{changes_rows, has_second_statement, Console, Consoles, RunStatement};
use super::edits::{self, Assignment, Change};
use super::filters::{conditions, find, order_by, Dialect};
use super::rows::{Grid, RowSink, Value};
use super::{
    message, too_slow, Cell, Column, Filter, ForeignKey, Index, Page, PageRequest, Schema,
    StatementResult, Table, TableDetails, TableKind, AGENT_TIME, IDLE_TIMEOUT, MAX_ROWS,
};
use crate::modules::fs::validate_path;

const DIALECT: Dialect = Dialect::Sqlite;
const HEADER: &[u8; 16] = b"SQLite format 3\0";
/// The database file itself; attached ones exist only in the console that attached them.
const SCHEMA: &str = "main";
const BUSY_TIMEOUT: Duration = Duration::from_secs(5);
/// How many steps of SQLite's machine pass between two looks at the cancel flag.
const STEPS_PER_CANCEL_CHECK: i32 = 10_000;

pub struct Sqlite {
    options: SqliteConnectOptions,
    pool: SqlitePool,
    consoles: Consoles<SqliteConnection>,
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

fn value(row: &SqliteRow, index: usize) -> Result<Value, sqlx::Error> {
    let raw = row.try_get_raw(index)?;
    if raw.is_null() {
        return Ok(Value::Null);
    }
    let kind = raw.type_info().name().to_string();
    Ok(match kind.as_str() {
        "INTEGER" => Value::Integer(row.try_get_unchecked(index)?),
        "REAL" => Value::Real(row.try_get_unchecked(index)?),
        "TEXT" => {
            let bytes: Vec<u8> = row.try_get_unchecked(index)?;
            Value::Text(String::from_utf8_lossy(&bytes).into_owned())
        }
        _ => Value::Blob(row.try_get_unchecked(index)?),
    })
}

fn row_values(row: &SqliteRow) -> Result<Vec<Value>, sqlx::Error> {
    (0..row.len()).map(|index| value(row, index)).collect()
}

fn bind(values: Vec<Option<String>>) -> Result<SqliteArguments, String> {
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
            .idle_timeout(IDLE_TIMEOUT)
            .connect_with(options.clone())
            .await
            .map_err(message)?;
        Ok(Self {
            options,
            pool,
            consoles: Consoles::default(),
        })
    }

    pub async fn close(&self) {
        self.consoles.remove_all().await;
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
            name: SCHEMA.into(),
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
                    base_type: String::new(),
                    type_name: String::new(),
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

    pub async fn table_details(&self, _schema: &str, table: &str) -> Result<TableDetails, String> {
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
                        target_schema: SCHEMA.into(),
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

    pub async fn rows(
        &self,
        _schema: &str,
        table: &str,
        request: PageRequest,
    ) -> Result<Page, String> {
        let columns = self.existing(table).await?;
        let limit = request.limit.clamp(1, MAX_ROWS);
        let (filter, values) = conditions(DIALECT, &columns, &request.filters)?;
        let order = order_by(DIALECT, &columns, &request.sort)?;
        let names: Vec<String> = columns.into_iter().map(|column| column.name).collect();
        let selected: Vec<String> = names.iter().map(|name| DIALECT.quote(name)).collect();
        // One row more than asked for tells whether there is another page.
        let sql = format!(
            "SELECT {} FROM {}{filter}{order} LIMIT {} OFFSET {}",
            selected.join(", "),
            DIALECT.quote(table),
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
            .map(|row| Ok(row_values(row)?.into_iter().map(Cell::from).collect()))
            .collect::<Result<_, sqlx::Error>>()
            .map_err(message)?;
        Ok(Page {
            columns: names,
            rows,
            has_more: found.len() > limit,
            duration_ms: started.elapsed().as_secs_f64() * 1000.0,
        })
    }

    pub async fn count(
        &self,
        _schema: &str,
        table: &str,
        filters: &[Filter],
    ) -> Result<u64, String> {
        let columns = self.existing(table).await?;
        let (filter, values) = conditions(DIALECT, &columns, filters)?;
        let sql = format!("SELECT count(*) FROM {}{filter}", DIALECT.quote(table));
        let count: i64 = sqlx::query_scalar_with(AssertSqlSafe(sql), bind(values)?)
            .fetch_one(&self.pool)
            .await
            .map_err(message)?;
        Ok(u64::try_from(count).unwrap_or_default())
    }

    pub async fn preview(
        &self,
        _schema: &str,
        table: &str,
        changes: &[Change],
    ) -> Result<Vec<String>, String> {
        let columns = self.existing(table).await?;
        edits::preview(DIALECT, &DIALECT.quote(table), &columns, changes)
    }

    pub async fn apply(
        &self,
        _schema: &str,
        table: &str,
        changes: &[Change],
    ) -> Result<(), String> {
        let columns = self.existing(table).await?;
        let name = DIALECT.quote(table);
        // Dropped without a commit, the transaction is rolled back.
        let mut transaction = self.pool.begin().await.map_err(message)?;
        for change in changes {
            let edit = edits::statement(DIALECT, &name, &columns, change, false)?;
            let done = sqlx::query_with(AssertSqlSafe(edit.sql), bind(edit.values)?)
                .execute(&mut *transaction)
                .await
                .map_err(message)?;
            edits::check_affected(change, done.rows_affected())?;
        }
        transaction.commit().await.map_err(message)
    }

    pub async fn value(
        &self,
        _schema: &str,
        table: &str,
        key: &[Assignment],
        column: &str,
    ) -> Result<Option<String>, String> {
        let columns = self.existing(table).await?;
        let column = find(&columns, column)?;
        let mut values = Vec::new();
        let condition = edits::key_condition(DIALECT, &columns, key, |value| {
            values.push(value.clone());
            DIALECT.placeholder(values.len())
        })?;
        let sql = format!(
            "SELECT {} FROM {} WHERE {condition}",
            DIALECT.as_text(&DIALECT.quote(&column.name)),
            DIALECT.quote(table)
        );
        sqlx::query_scalar_with(AssertSqlSafe(sql), bind(values)?)
            .fetch_one(&self.pool)
            .await
            .map_err(message)
    }

    async fn open_console(&self, id: &str) -> Result<Arc<Console<SqliteConnection>>, String> {
        let mut connection = self.options.connect().await.map_err(message)?;
        let canceled = interruptible(&mut connection).await?;
        Ok(self.consoles.add(id, connection, canceled, 0).await)
    }

    async fn console(&self, id: &str) -> Result<Arc<Console<SqliteConnection>>, String> {
        match self.consoles.get(id).await {
            Some(console) => Ok(console),
            None => self.open_console(id).await,
        }
    }

    pub async fn run(
        &self,
        id: &str,
        statements: &[String],
        limit: usize,
    ) -> Result<Vec<StatementResult>, String> {
        let console = self.console(id).await?;
        self.consoles.run(id, console, statements, limit).await
    }

    /// Hands all rows of a table to `sink`, in full.
    pub async fn read_table(
        &self,
        _schema: &str,
        table: &str,
        request: &PageRequest,
        with_generated: bool,
        sink: &mut dyn RowSink,
    ) -> Result<(), String> {
        let mut columns = self.existing(table).await?;
        let (filter, bound) = conditions(DIALECT, &columns, &request.filters)?;
        let order = order_by(DIALECT, &columns, &request.sort)?;
        columns.retain(|column| with_generated || !column.generated);
        let parts: Vec<String> = columns
            .iter()
            .map(|column| DIALECT.quote(&column.name))
            .collect();
        let sql = format!(
            "SELECT {} FROM {}{filter}{order}",
            parts.join(", "),
            DIALECT.quote(table)
        );
        sink.columns(columns.iter().map(|column| column.name.clone()).collect());
        let mut stream = sqlx::query_with(AssertSqlSafe(sql), bind(bound)?).fetch(&self.pool);
        while let Some(row) = stream.try_next().await.map_err(message)? {
            if !sink.wants_row() {
                break;
            }
            let values = row_values(&row);
            sink.row(values.map_err(message)?);
        }
        Ok(())
    }

    /// Runs one statement that cannot change anything, for an agent that did not ask: on a connection
    /// of its own that SQLite opens read-only.
    pub async fn read(&self, sql: &str, limit: usize) -> Result<StatementResult, String> {
        if has_second_statement(sql) {
            return Err("Only one statement can run at a time.".into());
        }
        let options = self.options.clone().read_only(true);
        let mut connection = options.connect().await.map_err(message)?;
        let expired = interruptible(&mut connection).await?;
        let mut grid = Grid::new(limit);
        let started = Instant::now();
        let outcome = {
            let mut run = std::pin::pin!(connection.run_statement(sql, &mut grid));
            tokio::select! {
                outcome = &mut run => outcome,
                () = tokio::time::sleep(AGENT_TIME) => {
                    expired.store(true, Ordering::Relaxed);
                    let _ = run.await;
                    return Err(too_slow());
                }
            }
        };
        let mut result = grid.result;
        result.duration_ms = started.elapsed().as_secs_f64() * 1000.0;
        result.error = outcome.err().map(message);
        let _ = connection.close().await;
        Ok(result)
    }

    /// Runs a statement in a console and hands all its rows to `sink`, in full.
    pub async fn read_query(
        &self,
        id: &str,
        sql: &str,
        sink: &mut dyn RowSink,
    ) -> Result<(), String> {
        let console = self.console(id).await?;
        self.consoles.read(id, console, sql, sink).await
    }

    /// Inserts rows, all of them or none; `names` says which column each value is for.
    pub async fn insert_rows(
        &self,
        _schema: &str,
        table: &str,
        names: &[&str],
        rows: &[Vec<Option<String>>],
    ) -> Result<(), String> {
        let columns = self.existing(table).await?;
        let name = DIALECT.quote(table);
        let mut transaction = self.pool.begin().await.map_err(message)?;
        let size = edits::rows_per_insert(names.len());
        for (index, part) in rows.chunks(size).enumerate() {
            let edit = edits::insert_many(DIALECT, &name, &columns, names, part)?;
            sqlx::query_with(AssertSqlSafe(edit.sql), bind(edit.values)?)
                .execute(&mut *transaction)
                .await
                .map_err(|error| {
                    let first = index * size + 1;
                    let last = first + part.len() - 1;
                    format!("Rows {first} to {last}: {}", message(error))
                })?;
        }
        transaction.commit().await.map_err(message)
    }

    pub async fn cancel(&self, id: &str) {
        self.consoles.cancel(id).await;
    }

    pub async fn close_console(&self, id: &str) {
        let removed = self.consoles.remove(id).await;
        if let Some(console) = removed.and_then(Arc::into_inner) {
            let _ = console.into_connection().close().await;
        }
    }
}

/// Lets a flag stop what the connection is doing.
async fn interruptible(connection: &mut SqliteConnection) -> Result<Arc<AtomicBool>, String> {
    let canceled = Arc::new(AtomicBool::new(false));
    let flag = canceled.clone();
    connection
        .lock_handle()
        .await
        .map_err(message)?
        .set_progress_handler(STEPS_PER_CANCEL_CHECK, move || {
            !flag.load(Ordering::Relaxed)
        });
    Ok(canceled)
}

impl RunStatement for SqliteConnection {
    async fn run_statement(
        &mut self,
        sql: &str,
        sink: &mut dyn RowSink,
    ) -> Result<(), sqlx::Error> {
        // The columns come from the statement itself, so an empty result still shows its header.
        let prepared = (&mut *self)
            .prepare(AssertSqlSafe(sql.to_string()).into_sql_str())
            .await?;
        let names: Vec<String> = prepared
            .columns()
            .iter()
            .map(|column| column.name().to_string())
            .collect();
        let has_columns = !names.is_empty();
        if has_columns {
            sink.columns(names);
        }
        let mut stream = sqlx::raw_sql(AssertSqlSafe(sql.to_string())).fetch_many(&mut *self);
        while let Some(step) = stream.try_next().await? {
            match step {
                Either::Left(done) => {
                    if changes_rows(sql) && !has_columns {
                        sink.affected(done.rows_affected());
                    }
                }
                Either::Right(_) if !sink.wants_row() => break,
                Either::Right(row) => sink.row(row_values(&row)?),
            }
        }
        Ok(())
    }
    async fn check_single(&mut self, sql: &str) -> Result<(), sqlx::Error> {
        self.prepare(AssertSqlSafe(sql.to_string()).into_sql_str())
            .await
            .map(|_| ())
    }
}
