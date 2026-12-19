//! MySQL and MariaDB.

use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use std::time::Instant;

use futures_util::TryStreamExt;
use sqlx::mysql::{
    MySqlArguments, MySqlConnectOptions, MySqlConnection, MySqlPool, MySqlPoolOptions, MySqlRow,
    MySqlSslMode,
};
use sqlx::{
    Arguments, AssertSqlSafe, Column as _, ConnectOptions, Connection, Either, Executor, Row,
    SqlSafeStr, Statement, TypeInfo, ValueRef,
};

use super::consoles::{changes_rows, reads_rows, Console, Consoles, RunStatement};
use super::edits::{self, Assignment, Change};
use super::filters::{conditions, find, order_by, Dialect};
use super::rows::{RowSink, Value};
use super::{
    agent_console, message, reach, too_slow, Cell, Column, Filter, ForeignKey, Index, Page,
    PageRequest, Schema, ServerSpec, StatementResult, Table, TableDetails, TableKind, Tls,
    AGENT_TIME, CONNECT_TIMEOUT, IDLE_TIMEOUT, MAX_ROWS,
};

const DIALECT: Dialect = Dialect::MySql;
const READ_ONLY: &str = "SET SESSION TRANSACTION READ ONLY";

pub struct Session {
    connection: MySqlConnection,
    pool: MySqlPool,
    thread: u64,
}

pub struct MySql {
    options: MySqlConnectOptions,
    read_only: bool,
    /// The database the connection is limited to; all of them when none was named.
    database: Option<String>,
    pool: MySqlPool,
    consoles: Consoles<Session>,
}

fn options(spec: &ServerSpec, password: Option<&str>) -> MySqlConnectOptions {
    let mut options = MySqlConnectOptions::new()
        .host(&spec.host)
        .port(spec.port)
        .username(&spec.user)
        // Statements prepared before a table changed would fail afterwards.
        .statement_cache_capacity(0)
        // The user's SQL keeps the meaning it has on this server.
        .pipes_as_concat(false)
        .no_engine_substitution(false)
        .timezone(None)
        // An edit that sets the value a row already has still counts as having found the row.
        .found_rows(true)
        .ssl_mode(match spec.tls {
            Tls::Off => MySqlSslMode::Disabled,
            Tls::Prefer => MySqlSslMode::Preferred,
            Tls::Require => MySqlSslMode::Required,
            Tls::Verify => MySqlSslMode::VerifyIdentity,
        });
    if let Some(database) = spec.database() {
        options = options.database(database);
    }
    if let Some(password) = password {
        options = options.password(password);
    }
    options.disable_statement_logging()
}

fn is_binary(type_name: &str) -> bool {
    matches!(
        type_name,
        "binary"
            | "varbinary"
            | "tinyblob"
            | "blob"
            | "mediumblob"
            | "longblob"
            | "geometry"
            | "point"
            | "linestring"
            | "polygon"
            | "multipoint"
            | "multilinestring"
            | "multipolygon"
            | "geometrycollection"
            | "geomcollection"
            | "vector"
    )
}

fn is_integer(type_name: &str) -> bool {
    matches!(
        type_name,
        "tinyint" | "smallint" | "mediumint" | "int" | "bigint" | "year" | "boolean" | "bit"
    )
}

fn value_of_text(type_name: &str, text: String) -> Value {
    if is_integer(type_name) {
        Value::integer(&text)
    } else if matches!(type_name, "float" | "double") {
        Value::real(&text)
    } else {
        Value::Text(text)
    }
}

/// The column as it is selected for the grid: text, or size and first bytes of binary data.
fn selected(column: &Column) -> String {
    let name = DIALECT.quote(&column.name);
    if is_binary(&column.type_name) {
        format!("CONCAT(OCTET_LENGTH({name}), ':', HEX(LEFT({name}, 32)))")
    } else if column.type_name == "bit" {
        format!("CAST({name} + 0 AS CHAR)")
    } else {
        format!("CAST({name} AS CHAR)")
    }
}

/// The column as it is selected for a file: binary data whole, as hex.
fn exported(column: &Column) -> String {
    if is_binary(&column.type_name) {
        format!("HEX({})", DIALECT.quote(&column.name))
    } else {
        selected(column)
    }
}

fn cell_of_column(column: &Column, text: Option<String>) -> Cell {
    let Some(text) = text else { return Cell::Null };
    if !is_binary(&column.type_name) {
        return Cell::from(value_of_text(&column.type_name, text));
    }
    let (size, hex) = text.split_once(':').unwrap_or(("0", ""));
    Cell::blob_from_hex(&hex.to_ascii_lowercase(), size.parse().unwrap_or_default())
}

/// Text with a binary collation, such as JSON in MariaDB, is announced as binary data.
fn is_readable(kind: &str, bytes: &[u8]) -> bool {
    (kind.ends_with("blob") || kind.ends_with("binary"))
        && std::str::from_utf8(bytes).is_ok_and(|text| {
            !text
                .chars()
                .any(|letter| letter.is_control() && !matches!(letter, '\n' | '\r' | '\t'))
        })
}

fn value(row: &MySqlRow, index: usize) -> Result<Value, sqlx::Error> {
    let raw = row.try_get_raw(index)?;
    if raw.is_null() {
        return Ok(Value::Null);
    }
    let kind = raw.type_info().name().to_ascii_lowercase();
    let kind = kind.trim_end_matches(" unsigned");
    let bytes: Vec<u8> = row.try_get_unchecked(index)?;
    if kind == "bit" {
        let number = bytes
            .iter()
            .fold(0_u64, |number, byte| (number << 8) | u64::from(*byte));
        return Ok(value_of_text(kind, number.to_string()));
    }
    if is_binary(kind) && !is_readable(kind, &bytes) {
        return Ok(Value::Blob(bytes));
    }
    Ok(value_of_text(
        kind,
        String::from_utf8_lossy(&bytes).into_owned(),
    ))
}

fn qualified(schema: &str, table: &str) -> String {
    format!("{}.{}", DIALECT.quote(schema), DIALECT.quote(table))
}

fn bind(values: Vec<Option<String>>) -> Result<MySqlArguments, String> {
    let mut arguments = MySqlArguments::default();
    for value in values {
        arguments.add(value).map_err(|error| error.to_string())?;
    }
    Ok(arguments)
}

/// Adds a row of a multi-column index or key to its group.
fn same_name<'a, T>(groups: &'a mut [(String, T)], name: &str) -> Option<&'a mut T> {
    groups
        .last_mut()
        .filter(|(last, _)| last == name)
        .map(|(_, group)| group)
}

impl MySql {
    pub async fn open(spec: &ServerSpec, password: Option<&str>) -> Result<Self, String> {
        let options = options(spec, password);
        reach(&options).await?;
        let read_only = spec.read_only;
        let pool = MySqlPoolOptions::new()
            .max_connections(4)
            .acquire_timeout(CONNECT_TIMEOUT)
            .idle_timeout(IDLE_TIMEOUT)
            .after_connect(move |connection, _| {
                Box::pin(async move {
                    if read_only {
                        connection.execute(READ_ONLY).await?;
                    }
                    Ok(())
                })
            })
            .connect_with(options.clone())
            .await
            .map_err(message)?;
        Ok(Self {
            options,
            read_only,
            database: spec.database().map(str::to_string),
            pool,
            consoles: Consoles::default(),
        })
    }

    pub async fn close(&self) {
        for console in self.consoles.remove_all().await {
            if console.is_running() {
                stop_query(&self.pool, console.server_id).await;
            }
        }
        self.pool.close().await;
    }

    /// Such as "8.4.3" or "11.4.2-MariaDB".
    pub async fn version(&self) -> Result<String, String> {
        let version: String = sqlx::query_scalar("SELECT CAST(VERSION() AS CHAR)")
            .fetch_one(&self.pool)
            .await
            .map_err(message)?;
        Ok(match version.find("-MariaDB") {
            Some(end) => format!("{}-MariaDB", &version[..end]),
            None => version,
        })
    }

    pub async fn schemas(&self) -> Result<Vec<Schema>, String> {
        let mut schemas: Vec<Schema> = Vec::new();
        for (schema, table) in self.describe(self.database.as_deref(), None).await? {
            match schemas.last_mut() {
                Some(last) if last.name == schema => last.tables.push(table),
                _ => schemas.push(Schema {
                    name: schema,
                    tables: vec![table],
                }),
            }
        }
        Ok(schemas)
    }

    async fn describe(
        &self,
        schema: Option<&str>,
        table: Option<&str>,
    ) -> Result<Vec<(String, Table)>, String> {
        // The catalog answers with binary strings on some versions, hence the casts.
        let rows = sqlx::query(
            "SELECT CAST(t.TABLE_SCHEMA AS CHAR) AS table_schema, \
                    CAST(t.TABLE_NAME AS CHAR) AS table_name, \
                    CAST(t.TABLE_TYPE AS CHAR) AS table_type, \
                    CAST(c.COLUMN_NAME AS CHAR) AS column_name, \
                    CAST(c.COLUMN_TYPE AS CHAR) AS column_type, \
                    LOWER(CAST(c.DATA_TYPE AS CHAR)) AS data_type, \
                    CAST(c.IS_NULLABLE AS CHAR) AS is_nullable, \
                    CAST(c.COLUMN_DEFAULT AS CHAR) AS column_default, \
                    LOWER(CAST(c.EXTRA AS CHAR)) AS extra, \
                    CAST(k.SEQ_IN_INDEX AS CHAR) AS key_position \
             FROM information_schema.TABLES t \
             JOIN information_schema.COLUMNS c \
               ON c.TABLE_SCHEMA = t.TABLE_SCHEMA AND c.TABLE_NAME = t.TABLE_NAME \
             LEFT JOIN information_schema.STATISTICS k \
               ON k.TABLE_SCHEMA = c.TABLE_SCHEMA AND k.TABLE_NAME = c.TABLE_NAME \
              AND k.COLUMN_NAME = c.COLUMN_NAME AND k.INDEX_NAME = 'PRIMARY' \
             WHERE t.TABLE_SCHEMA NOT IN \
                   ('mysql', 'information_schema', 'performance_schema', 'sys') \
               AND (? IS NULL OR t.TABLE_SCHEMA = ?) AND (? IS NULL OR t.TABLE_NAME = ?) \
             ORDER BY t.TABLE_SCHEMA, t.TABLE_NAME, c.ORDINAL_POSITION",
        )
        .bind(schema)
        .bind(schema)
        .bind(table)
        .bind(table)
        .fetch_all(&self.pool)
        .await
        .map_err(message)?;

        let mut tables: Vec<(String, Table)> = Vec::new();
        for row in &rows {
            let text = |name: &str| row.try_get::<String, _>(name).map_err(message);
            let optional = |name: &str| row.try_get::<Option<String>, _>(name).map_err(message);
            let (schema, name) = (text("table_schema")?, text("table_name")?);
            let is_same = tables
                .last()
                .is_some_and(|(last, table)| *last == schema && table.name == name);
            if !is_same {
                let kind = if text("table_type")?.contains("VIEW") {
                    TableKind::View
                } else {
                    TableKind::Table
                };
                tables.push((
                    schema,
                    Table {
                        name,
                        kind,
                        columns: Vec::new(),
                    },
                ));
            }
            let type_name = text("data_type")?;
            // "DEFAULT_GENERATED" only marks a default that is an expression.
            let extra = optional("extra")?.unwrap_or_default();
            let column = Column {
                name: text("column_name")?,
                data_type: text("column_type")?,
                base_type: type_name.clone(),
                type_name,
                nullable: text("is_nullable")? == "YES",
                primary_key: optional("key_position")?.and_then(|position| position.parse().ok()),
                default_value: optional("column_default")?,
                generated: extra.contains("virtual") || extra.contains("stored generated"),
            };
            if let Some((_, table)) = tables.last_mut() {
                table.columns.push(column);
            }
        }
        Ok(tables)
    }

    /// The columns of a table that exists, so its name can be used in SQL.
    async fn columns(&self, schema: &str, table: &str) -> Result<Vec<Column>, String> {
        self.describe(Some(schema), Some(table))
            .await?
            .pop()
            .map(|(_, table)| table.columns)
            .ok_or_else(|| format!("There is no table named {schema}.{table}"))
    }

    pub async fn table_details(&self, schema: &str, table: &str) -> Result<TableDetails, String> {
        self.columns(schema, table).await?;
        let index_rows: Vec<(String, String, Option<String>)> = sqlx::query_as(
            "SELECT CAST(INDEX_NAME AS CHAR), CAST(NON_UNIQUE AS CHAR), \
                    CAST(COLUMN_NAME AS CHAR) \
             FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? \
             ORDER BY INDEX_NAME <> 'PRIMARY', INDEX_NAME, SEQ_IN_INDEX",
        )
        .bind(schema)
        .bind(table)
        .fetch_all(&self.pool)
        .await
        .map_err(message)?;
        let mut indexes: Vec<(String, Index)> = Vec::new();
        for (name, non_unique, column) in index_rows {
            let column = column.unwrap_or_else(|| "(expression)".into());
            if let Some(index) = same_name(&mut indexes, &name) {
                index.columns.push(column);
                continue;
            }
            let index = Index {
                name: name.clone(),
                unique: non_unique == "0",
                columns: vec![column],
            };
            indexes.push((name, index));
        }

        type KeyRow = (String, String, String, String, String, String, String);
        let key_rows: Vec<KeyRow> = sqlx::query_as(
            "SELECT CAST(k.CONSTRAINT_NAME AS CHAR), CAST(k.COLUMN_NAME AS CHAR), \
                    CAST(k.REFERENCED_TABLE_SCHEMA AS CHAR), \
                    CAST(k.REFERENCED_TABLE_NAME AS CHAR), \
                    CAST(k.REFERENCED_COLUMN_NAME AS CHAR), \
                    CAST(r.UPDATE_RULE AS CHAR), CAST(r.DELETE_RULE AS CHAR) \
             FROM information_schema.KEY_COLUMN_USAGE k \
             JOIN information_schema.REFERENTIAL_CONSTRAINTS r \
               ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.TABLE_NAME = k.TABLE_NAME \
              AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME \
             WHERE k.TABLE_SCHEMA = ? AND k.TABLE_NAME = ? \
               AND k.REFERENCED_TABLE_NAME IS NOT NULL \
             ORDER BY k.CONSTRAINT_NAME, k.ORDINAL_POSITION",
        )
        .bind(schema)
        .bind(table)
        .fetch_all(&self.pool)
        .await
        .map_err(message)?;
        let mut keys: Vec<(String, ForeignKey)> = Vec::new();
        for (name, column, target_schema, target_table, target, on_update, on_delete) in key_rows {
            if let Some(key) = same_name(&mut keys, &name) {
                key.columns.push(column);
                key.target_columns.push(target);
                continue;
            }
            let key = ForeignKey {
                columns: vec![column],
                target_schema,
                target_table,
                target_columns: vec![target],
                on_update,
                on_delete,
            };
            keys.push((name, key));
        }

        let sql = format!("SHOW CREATE TABLE {}", qualified(schema, table));
        let created = sqlx::raw_sql(AssertSqlSafe(sql))
            .fetch_one(&self.pool)
            .await
            .map_err(message)?;
        let ddl: Vec<u8> = created.try_get_unchecked(1).map_err(message)?;

        Ok(TableDetails {
            indexes: indexes.into_iter().map(|(_, index)| index).collect(),
            foreign_keys: keys.into_iter().map(|(_, key)| key).collect(),
            ddl: format!("{};", String::from_utf8_lossy(&ddl)),
        })
    }

    pub async fn rows(
        &self,
        schema: &str,
        table: &str,
        request: PageRequest,
    ) -> Result<Page, String> {
        let columns = self.columns(schema, table).await?;
        let limit = request.limit.clamp(1, MAX_ROWS);
        let (filter, values) = conditions(DIALECT, &columns, &request.filters)?;
        let order = order_by(DIALECT, &columns, &request.sort)?;
        let parts: Vec<String> = columns.iter().map(selected).collect();
        let sql = format!(
            "SELECT {} FROM {}{filter}{order} LIMIT {} OFFSET {}",
            parts.join(", "),
            qualified(schema, table),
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
            .map(|row| {
                columns
                    .iter()
                    .enumerate()
                    .map(|(index, column)| {
                        let bytes: Option<Vec<u8>> = row.try_get_unchecked(index)?;
                        let text = bytes.map(|bytes| String::from_utf8_lossy(&bytes).into_owned());
                        Ok(cell_of_column(column, text))
                    })
                    .collect()
            })
            .collect::<Result<_, sqlx::Error>>()
            .map_err(message)?;
        Ok(Page {
            columns: columns.into_iter().map(|column| column.name).collect(),
            rows,
            has_more: found.len() > limit,
            duration_ms: started.elapsed().as_secs_f64() * 1000.0,
        })
    }

    pub async fn count(
        &self,
        schema: &str,
        table: &str,
        filters: &[Filter],
    ) -> Result<u64, String> {
        let columns = self.columns(schema, table).await?;
        let (filter, values) = conditions(DIALECT, &columns, filters)?;
        let sql = format!("SELECT count(*) FROM {}{filter}", qualified(schema, table));
        let count: i64 = sqlx::query_scalar_with(AssertSqlSafe(sql), bind(values)?)
            .fetch_one(&self.pool)
            .await
            .map_err(message)?;
        Ok(u64::try_from(count).unwrap_or_default())
    }

    pub async fn preview(
        &self,
        schema: &str,
        table: &str,
        changes: &[Change],
    ) -> Result<Vec<String>, String> {
        let columns = self.columns(schema, table).await?;
        edits::preview(DIALECT, &qualified(schema, table), &columns, changes)
    }

    pub async fn apply(&self, schema: &str, table: &str, changes: &[Change]) -> Result<(), String> {
        let columns = self.columns(schema, table).await?;
        let name = qualified(schema, table);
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
        schema: &str,
        table: &str,
        key: &[Assignment],
        column: &str,
    ) -> Result<Option<String>, String> {
        let columns = self.columns(schema, table).await?;
        let column = find(&columns, column)?;
        let mut values = Vec::new();
        let condition = edits::key_condition(DIALECT, &columns, key, |value| {
            values.push(value.clone());
            DIALECT.placeholder(values.len())
        })?;
        let sql = format!(
            "SELECT {} FROM {} WHERE {condition}",
            DIALECT.as_text(&DIALECT.quote(&column.name)),
            qualified(schema, table)
        );
        let row = sqlx::query_with(AssertSqlSafe(sql), bind(values)?)
            .fetch_one(&self.pool)
            .await
            .map_err(message)?;
        let bytes: Option<Vec<u8>> = row.try_get_unchecked(0).map_err(message)?;
        Ok(bytes.map(|bytes| String::from_utf8_lossy(&bytes).into_owned()))
    }

    async fn console(&self, id: &str) -> Result<Arc<Console<Session>>, String> {
        Ok(match self.consoles.get(id).await {
            Some(console) => console,
            None => {
                let mut connection = self.options.connect().await.map_err(message)?;
                if self.read_only {
                    connection.execute(READ_ONLY).await.map_err(message)?;
                }
                let thread: u64 = sqlx::query_scalar("SELECT CAST(CONNECTION_ID() AS UNSIGNED)")
                    .fetch_one(&mut connection)
                    .await
                    .map_err(message)?;
                let session = Session {
                    connection,
                    pool: self.pool.clone(),
                    thread,
                };
                let canceled = Arc::new(AtomicBool::new(false));
                self.consoles.add(id, session, canceled, thread).await
            }
        })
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
        schema: &str,
        table: &str,
        request: &PageRequest,
        with_generated: bool,
        sink: &mut dyn RowSink,
    ) -> Result<(), String> {
        let mut columns = self.columns(schema, table).await?;
        let (filter, bound) = conditions(DIALECT, &columns, &request.filters)?;
        let order = order_by(DIALECT, &columns, &request.sort)?;
        columns.retain(|column| with_generated || !column.generated);
        let parts: Vec<String> = columns.iter().map(exported).collect();
        let sql = format!(
            "SELECT {} FROM {}{filter}{order}",
            parts.join(", "),
            qualified(schema, table)
        );
        sink.columns(columns.iter().map(|column| column.name.clone()).collect());
        let mut stream = sqlx::query_with(AssertSqlSafe(sql), bind(bound)?).fetch(&self.pool);
        while let Some(row) = stream.try_next().await.map_err(message)? {
            if !sink.wants_row() {
                break;
            }
            let values = columns
                .iter()
                .enumerate()
                .map(|(index, column)| {
                    let bytes: Option<Vec<u8>> = row.try_get_unchecked(index)?;
                    let Some(bytes) = bytes else {
                        return Ok(Value::Null);
                    };
                    let text = String::from_utf8_lossy(&bytes).into_owned();
                    Ok(if is_binary(&column.type_name) {
                        Value::blob_from_hex(&text)
                    } else {
                        value_of_text(&column.type_name, text)
                    })
                })
                .collect::<Result<Vec<_>, sqlx::Error>>();
            sink.row(values.map_err(message)?);
        }
        Ok(())
    }

    /// Runs one statement that cannot change anything, for an agent that did not ask. It gets a
    /// connection of its own, and what it did is rolled back when that closes.
    pub async fn read(&self, sql: &str, limit: usize) -> Result<StatementResult, String> {
        let id = agent_console();
        let outcome = self.read_in(&id, sql, limit).await;
        self.close_console(&id).await;
        outcome
    }

    async fn read_in(&self, id: &str, sql: &str, limit: usize) -> Result<StatementResult, String> {
        self.console(id).await?;
        self.consoles.check_single(id, sql).await?;
        let statements = ["START TRANSACTION READ ONLY".to_string(), sql.to_string()];
        let mut run = std::pin::pin!(self.run(id, &statements, limit));
        let mut results = tokio::select! {
            results = &mut run => results?,
            () = tokio::time::sleep(AGENT_TIME) => {
                self.cancel(id).await;
                let _ = run.await;
                return Err(too_slow());
            }
        };
        results
            .pop()
            .ok_or_else(|| "The statement did not run.".into())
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
        schema: &str,
        table: &str,
        names: &[&str],
        rows: &[Vec<Option<String>>],
    ) -> Result<(), String> {
        let columns = self.columns(schema, table).await?;
        let name = qualified(schema, table);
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
        if let Some(console) = self.consoles.cancel(id).await {
            stop_query(&self.pool, console.server_id).await;
        }
    }

    pub async fn close_console(&self, id: &str) {
        let Some(console) = self.consoles.remove(id).await else {
            return;
        };
        if console.is_running() {
            stop_query(&self.pool, console.server_id).await;
        }
        if let Some(console) = Arc::into_inner(console) {
            let _ = console.into_connection().connection.close().await;
        }
    }
}

async fn stop_query(pool: &MySqlPool, thread: u64) {
    let sql = format!("KILL QUERY {thread}");
    let _ = sqlx::raw_sql(AssertSqlSafe(sql)).execute(pool).await;
}

impl RunStatement for Session {
    async fn run_statement(
        &mut self,
        sql: &str,
        sink: &mut dyn RowSink,
    ) -> Result<(), sqlx::Error> {
        let mut stopped = false;
        let mut has_columns = false;
        let mut affected = None;
        let mut stream =
            sqlx::raw_sql(AssertSqlSafe(sql.to_string())).fetch_many(&mut self.connection);
        loop {
            let step = match stream.try_next().await {
                Err(_) if stopped => break,
                other => other?,
            };
            let Some(step) = step else { break };
            match step {
                Either::Left(done) => affected = Some(done.rows_affected()),
                Either::Right(row) => {
                    if !has_columns {
                        has_columns = true;
                        sink.columns(names(row.columns()));
                    }
                    if !sink.wants_row() {
                        // The rest would have to be read before the next statement; an open
                        // transaction survives this.
                        if !stopped {
                            stopped = true;
                            stop_query(&self.pool, self.thread).await;
                        }
                        continue;
                    }
                    let values = (0..row.len())
                        .map(|index| value(&row, index))
                        .collect::<Result<_, _>>()?;
                    sink.row(values);
                }
            }
        }
        drop(stream);
        if !has_columns && reads_rows(sql) {
            let prepared = (&mut self.connection)
                .prepare(AssertSqlSafe(sql.to_string()).into_sql_str())
                .await?;
            has_columns = !prepared.columns().is_empty();
            if has_columns {
                sink.columns(names(prepared.columns()));
            }
        }
        if let Some(count) = affected.filter(|_| !has_columns && changes_rows(sql)) {
            sink.affected(count);
        }
        Ok(())
    }
    async fn check_single(&mut self, sql: &str) -> Result<(), sqlx::Error> {
        (&mut self.connection)
            .prepare(AssertSqlSafe(sql.to_string()).into_sql_str())
            .await
            .map(|_| ())
    }
}

fn names(columns: &[sqlx::mysql::MySqlColumn]) -> Vec<String> {
    columns
        .iter()
        .map(|column| column.name().to_string())
        .collect()
}
