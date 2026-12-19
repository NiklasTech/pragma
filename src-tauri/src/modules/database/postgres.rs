use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use std::time::{Duration, Instant};

use futures_util::TryStreamExt;
use sqlx::postgres::{
    PgArguments, PgConnectOptions, PgConnection, PgPool, PgPoolOptions, PgRow, PgSslMode,
};
use sqlx::{
    Arguments, AssertSqlSafe, Column as _, ConnectOptions, Either, Executor, Row, SqlSafeStr,
    Statement, TypeInfo, ValueRef,
};

use super::consoles::{
    changes_rows, reads_rows, transaction_after, Console, Consoles, RunStatement,
};
use super::edits::{self, Assignment, Change};
use super::filters::{conditions, find, order_by, Dialect};
use super::rows::{RowSink, Value};
use super::{
    agent_console, message, reach, too_slow, Cell, Column, Filter, ForeignKey, Index, Page,
    PageRequest, Schema, ServerSpec, StatementResult, Table, TableDetails, TableKind, Tls,
    AGENT_TIME, CONNECT_TIMEOUT, IDLE_TIMEOUT, MAX_ROWS,
};

const DIALECT: Dialect = Dialect::Postgres;
/// How long leftover rows of a cut result are read before the query is stopped instead.
const DRAIN_TIME: Duration = Duration::from_millis(200);

pub struct Session {
    connection: PgConnection,
    pool: PgPool,
    pid: i32,
    in_transaction: bool,
}

pub struct Postgres {
    options: PgConnectOptions,
    pool: PgPool,
    consoles: Consoles<Session>,
}

fn options(spec: &ServerSpec, password: Option<&str>) -> PgConnectOptions {
    let mut options = PgConnectOptions::new_without_pgpass()
        .host(&spec.host)
        .port(spec.port)
        .username(&spec.user)
        .application_name("Pragma")
        // Statements prepared before a table changed would fail afterwards.
        .statement_cache_capacity(0)
        .ssl_mode(match spec.tls {
            Tls::Off => PgSslMode::Disable,
            Tls::Prefer => PgSslMode::Prefer,
            Tls::Require => PgSslMode::Require,
            Tls::Verify => PgSslMode::VerifyFull,
        });
    if let Some(database) = spec.database() {
        options = options.database(database);
    }
    if let Some(password) = password {
        options = options.password(password);
    }
    if spec.read_only {
        options = options.options([("default_transaction_read_only", "on")]);
    }
    options.disable_statement_logging()
}

fn value(kind: &str, text: Option<&str>) -> Value {
    let Some(text) = text else { return Value::Null };
    match kind.to_ascii_lowercase().as_str() {
        "int2" | "int4" | "int8" | "oid" => Value::integer(text),
        "float4" | "float8" => Value::real(text),
        "bool" if text.starts_with('t') => Value::Text("true".into()),
        "bool" => Value::Text("false".into()),
        "bytea" => match text.strip_prefix("\\x") {
            Some(hex) => Value::blob_from_hex(hex),
            None => Value::Text(text.into()),
        },
        // Filled up with spaces to the length of the column.
        "char" | "bpchar" => Value::Text(text.trim_end_matches(' ').into()),
        _ => Value::Text(text.into()),
    }
}

fn action(code: &str) -> String {
    match code {
        "r" => "RESTRICT",
        "c" => "CASCADE",
        "n" => "SET NULL",
        "d" => "SET DEFAULT",
        _ => "NO ACTION",
    }
    .into()
}

fn qualified(schema: &str, table: &str) -> String {
    format!("{}.{}", DIALECT.quote(schema), DIALECT.quote(table))
}

fn bind(values: Vec<Option<String>>) -> Result<PgArguments, String> {
    let mut arguments = PgArguments::default();
    for value in values {
        arguments.add(value).map_err(|error| error.to_string())?;
    }
    Ok(arguments)
}

impl Postgres {
    pub async fn open(spec: &ServerSpec, password: Option<&str>) -> Result<Self, String> {
        let options = options(spec, password);
        reach(&options).await?;
        let pool = PgPoolOptions::new()
            .max_connections(4)
            .acquire_timeout(CONNECT_TIMEOUT)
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
        for console in self.consoles.remove_all().await {
            if console.is_running() {
                self.stop(console.server_id).await;
            }
        }
        self.pool.close().await;
    }

    pub async fn version(&self) -> Result<String, String> {
        let version: String = sqlx::query_scalar("SELECT current_setting('server_version')")
            .fetch_one(&self.pool)
            .await
            .map_err(message)?;
        // "17.2 (Debian 17.2-1.pgdg120+1)" says the same as "17.2".
        Ok(version.split(' ').next().unwrap_or_default().to_string())
    }

    pub async fn schemas(&self) -> Result<Vec<Schema>, String> {
        let rows = self.describe(None).await?;
        let mut schemas: Vec<Schema> = Vec::new();
        for (schema, table) in rows {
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

    /// The tables with their columns, all of them or one.
    async fn describe(&self, only: Option<(&str, &str)>) -> Result<Vec<(String, Table)>, String> {
        let rows = sqlx::query(
            "SELECT n.nspname::text AS schema, c.relname::text AS name, c.relkind::text AS kind, \
                    a.attname::text AS column_name, format_type(a.atttypid, a.atttypmod) AS type, \
                    format_type(a.atttypid, NULL) AS base_type, t.typname::text AS type_name, \
                    a.attnotnull AS not_null, pg_get_expr(d.adbin, d.adrelid) AS default_value, \
                    a.attgenerated::text <> '' AS generated, \
                    (SELECT k.position FROM unnest(i.indkey::int2[]) WITH ORDINALITY \
                     AS k(attnum, position) WHERE k.attnum = a.attnum) AS primary_key \
             FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace \
             LEFT JOIN pg_attribute a \
                    ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped \
             LEFT JOIN pg_type t ON t.oid = a.atttypid \
             LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum \
             LEFT JOIN pg_index i ON i.indrelid = c.oid AND i.indisprimary \
             WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f') AND NOT c.relispartition \
               AND n.nspname <> 'information_schema' AND n.nspname NOT LIKE 'pg!_%' ESCAPE '!' \
               AND ($1::text IS NULL OR (n.nspname = $1 AND c.relname = $2)) \
             ORDER BY n.nspname, c.relname, a.attnum",
        )
        .bind(only.map(|(schema, _)| schema))
        .bind(only.map(|(_, table)| table))
        .fetch_all(&self.pool)
        .await
        .map_err(message)?;

        let read = |row: &PgRow| -> Result<(String, String, String, Option<Column>), sqlx::Error> {
            let name: Option<String> = row.try_get("column_name")?;
            let column = match name {
                None => None,
                Some(name) => Some(Column {
                    name,
                    data_type: row.try_get("type")?,
                    base_type: row.try_get("base_type")?,
                    type_name: row.try_get("type_name")?,
                    nullable: !row.try_get::<bool, _>("not_null")?,
                    primary_key: row
                        .try_get::<Option<i64>, _>("primary_key")?
                        .and_then(|position| u32::try_from(position).ok()),
                    default_value: row.try_get("default_value")?,
                    generated: row.try_get("generated")?,
                }),
            };
            Ok((
                row.try_get("schema")?,
                row.try_get("name")?,
                row.try_get("kind")?,
                column,
            ))
        };
        let mut tables: Vec<(String, Table)> = Vec::new();
        for row in &rows {
            let (schema, name, kind, column) = read(row).map_err(message)?;
            let is_same = tables
                .last()
                .is_some_and(|(last, table)| *last == schema && table.name == name);
            if !is_same {
                let kind = match kind.as_str() {
                    "v" | "m" => TableKind::View,
                    _ => TableKind::Table,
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
            if let Some((_, table)) = tables.last_mut() {
                table.columns.extend(column);
            }
        }
        Ok(tables)
    }

    /// The table, which exists, so its name can be used in SQL.
    async fn existing(&self, schema: &str, table: &str) -> Result<Table, String> {
        self.describe(Some((schema, table)))
            .await?
            .pop()
            .map(|(_, table)| table)
            .ok_or_else(|| format!("There is no table named {schema}.{table}"))
    }

    pub async fn table_details(&self, schema: &str, table: &str) -> Result<TableDetails, String> {
        let described = self.existing(schema, table).await?;
        let name = qualified(schema, table);

        let indexes: Vec<(String, bool, Vec<String>, String, bool)> = sqlx::query_as(
            "SELECT c.relname::text, i.indisunique, \
                    ARRAY(SELECT pg_get_indexdef(i.indexrelid, k, true) \
                          FROM generate_series(1, i.indnkeyatts) AS k), \
                    pg_get_indexdef(i.indexrelid), \
                    EXISTS (SELECT 1 FROM pg_constraint o WHERE o.conindid = i.indexrelid \
                            AND o.contype IN ('p', 'u', 'x')) \
             FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid \
             WHERE i.indrelid = $1::regclass ORDER BY NOT i.indisprimary, c.relname",
        )
        .bind(&name)
        .fetch_all(&self.pool)
        .await
        .map_err(message)?;

        type KeyRow = (Vec<String>, String, String, Vec<String>, String, String);
        let keys: Vec<KeyRow> = sqlx::query_as(
            "SELECT ARRAY(SELECT a.attname::text FROM unnest(o.conkey) WITH ORDINALITY k(n, p) \
                          JOIN pg_attribute a ON a.attrelid = o.conrelid AND a.attnum = k.n \
                          ORDER BY k.p), \
                    n.nspname::text, c.relname::text, \
                    ARRAY(SELECT a.attname::text FROM unnest(o.confkey) WITH ORDINALITY k(n, p) \
                          JOIN pg_attribute a ON a.attrelid = o.confrelid AND a.attnum = k.n \
                          ORDER BY k.p), \
                    o.confupdtype::text, o.confdeltype::text \
             FROM pg_constraint o JOIN pg_class c ON c.oid = o.confrelid \
             JOIN pg_namespace n ON n.oid = c.relnamespace \
             WHERE o.conrelid = $1::regclass AND o.contype = 'f' ORDER BY o.conname",
        )
        .bind(&name)
        .fetch_all(&self.pool)
        .await
        .map_err(message)?;

        let mut ddl = match described.kind {
            TableKind::View => {
                let (kind, body): (String, String) = sqlx::query_as(
                    "SELECT relkind::text, pg_get_viewdef(oid, true) FROM pg_class \
                     WHERE oid = $1::regclass",
                )
                .bind(&name)
                .fetch_one(&self.pool)
                .await
                .map_err(message)?;
                let materialized = if kind == "m" { "MATERIALIZED " } else { "" };
                format!("CREATE {materialized}VIEW {name} AS\n{}", body.trim_end())
            }
            TableKind::Table => self.table_ddl(&name, &described.columns).await?,
        };
        for (_, _, _, definition, from_constraint) in &indexes {
            if !from_constraint {
                ddl.push_str(&format!("\n\n{definition};"));
            }
        }

        Ok(TableDetails {
            indexes: indexes
                .into_iter()
                .map(|(name, unique, columns, _, _)| Index {
                    name,
                    unique,
                    columns,
                })
                .collect(),
            foreign_keys: keys
                .into_iter()
                .map(
                    |(columns, target_schema, target_table, target, update, delete)| ForeignKey {
                        columns,
                        target_schema,
                        target_table,
                        target_columns: target,
                        on_update: action(&update),
                        on_delete: action(&delete),
                    },
                )
                .collect(),
            ddl,
        })
    }

    /// PostgreSQL does not keep the statement that made a table, so it is put together again.
    async fn table_ddl(&self, name: &str, columns: &[Column]) -> Result<String, String> {
        let constraints: Vec<(String, String)> = sqlx::query_as(
            "SELECT conname::text, pg_get_constraintdef(oid, true) FROM pg_constraint \
             WHERE conrelid = $1::regclass AND contype IN ('p', 'u', 'f', 'c', 'x') \
             ORDER BY array_position(ARRAY['p', 'u', 'f', 'c', 'x'], contype::text), conname",
        )
        .bind(name)
        .fetch_all(&self.pool)
        .await
        .map_err(message)?;
        let mut lines: Vec<String> = columns
            .iter()
            .map(|column| {
                let mut line = format!("    {} {}", DIALECT.quote(&column.name), column.data_type);
                match &column.default_value {
                    Some(value) if column.generated => {
                        line.push_str(&format!(" GENERATED ALWAYS AS ({value}) STORED"));
                    }
                    Some(value) => line.push_str(&format!(" DEFAULT {value}")),
                    None => {}
                }
                if !column.nullable {
                    line.push_str(" NOT NULL");
                }
                line
            })
            .collect();
        lines.extend(constraints.into_iter().map(|(constraint, definition)| {
            format!("    CONSTRAINT {} {definition}", DIALECT.quote(&constraint))
        }));
        Ok(format!("CREATE TABLE {name} (\n{}\n);", lines.join(",\n")))
    }

    pub async fn rows(
        &self,
        schema: &str,
        table: &str,
        request: PageRequest,
    ) -> Result<Page, String> {
        let columns = self.existing(schema, table).await?.columns;
        let limit = request.limit.clamp(1, MAX_ROWS);
        let (filter, values) = conditions(DIALECT, &columns, &request.filters)?;
        let order = order_by(DIALECT, &columns, &request.sort)?;
        // Every type can be read as text, also those of extensions.
        let selected: Vec<String> = columns
            .iter()
            .map(|column| format!("{}::text", DIALECT.quote(&column.name)))
            .collect();
        let sql = format!(
            "SELECT {} FROM {}{filter}{order} LIMIT {} OFFSET {}",
            selected.join(", "),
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
                        let text: Option<&str> = row.try_get(index)?;
                        Ok(Cell::from(value(&column.type_name, text)))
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
        let columns = self.existing(schema, table).await?.columns;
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
        let columns = self.existing(schema, table).await?.columns;
        edits::preview(DIALECT, &qualified(schema, table), &columns, changes)
    }

    pub async fn apply(&self, schema: &str, table: &str, changes: &[Change]) -> Result<(), String> {
        let columns = self.existing(schema, table).await?.columns;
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
        let columns = self.existing(schema, table).await?.columns;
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
        sqlx::query_scalar_with(AssertSqlSafe(sql), bind(values)?)
            .fetch_one(&self.pool)
            .await
            .map_err(message)
    }

    async fn console(&self, id: &str) -> Result<Arc<Console<Session>>, String> {
        Ok(match self.consoles.get(id).await {
            Some(console) => console,
            None => {
                let mut connection = self.options.connect().await.map_err(message)?;
                let pid: i32 = sqlx::query_scalar("SELECT pg_backend_pid()")
                    .fetch_one(&mut connection)
                    .await
                    .map_err(message)?;
                let session = Session {
                    connection,
                    pool: self.pool.clone(),
                    pid,
                    in_transaction: false,
                };
                let canceled = Arc::new(AtomicBool::new(false));
                let server_id = u64::try_from(pid).unwrap_or_default();
                self.consoles.add(id, session, canceled, server_id).await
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
        let mut columns = self.existing(schema, table).await?.columns;
        let (filter, bound) = conditions(DIALECT, &columns, &request.filters)?;
        let order = order_by(DIALECT, &columns, &request.sort)?;
        columns.retain(|column| with_generated || !column.generated);
        let parts: Vec<String> = columns
            .iter()
            .map(|column| format!("{}::text", DIALECT.quote(&column.name)))
            .collect();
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
                    let text: Option<&str> = row.try_get(index)?;
                    Ok(value(&column.type_name, text))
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
        let statements = ["BEGIN READ ONLY".to_string(), sql.to_string()];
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
        let columns = self.existing(schema, table).await?.columns;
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

    async fn stop(&self, pid: u64) {
        if let Ok(pid) = i32::try_from(pid) {
            stop_query(&self.pool, pid).await;
        }
    }

    pub async fn cancel(&self, id: &str) {
        if let Some(console) = self.consoles.cancel(id).await {
            self.stop(console.server_id).await;
        }
    }

    pub async fn close_console(&self, id: &str) {
        let Some(console) = self.consoles.remove(id).await else {
            return;
        };
        if console.is_running() {
            self.stop(console.server_id).await;
        }
        if let Some(console) = Arc::into_inner(console) {
            use sqlx::Connection;
            let _ = console.into_connection().connection.close().await;
        }
    }
}

async fn stop_query(pool: &PgPool, pid: i32) {
    let _ = sqlx::query("SELECT pg_cancel_backend($1)")
        .bind(pid)
        .execute(pool)
        .await;
}

impl RunStatement for Session {
    async fn run_statement(
        &mut self,
        sql: &str,
        sink: &mut dyn RowSink,
    ) -> Result<(), sqlx::Error> {
        let mut cut_at: Option<Instant> = None;
        let mut stopped = false;
        let mut has_columns = false;
        let mut affected = None;
        // Without parameters the server sends every type as text.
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
                        let since = *cut_at.get_or_insert_with(Instant::now);
                        // Stopping the query would also end an open transaction, so that waits.
                        if !stopped && !self.in_transaction && since.elapsed() > DRAIN_TIME {
                            stopped = true;
                            stop_query(&self.pool, self.pid).await;
                        }
                        continue;
                    }
                    let values = (0..row.len())
                        .map(|index| {
                            let raw = row.try_get_raw(index)?;
                            let kind = raw.type_info().name().to_string();
                            if raw.is_null() {
                                return Ok(Value::Null);
                            }
                            let text = raw.as_str().map_err(sqlx::Error::Decode)?;
                            Ok(value(&kind, Some(text)))
                        })
                        .collect::<Result<_, sqlx::Error>>()?;
                    sink.row(values);
                }
            }
        }
        drop(stream);
        self.in_transaction = transaction_after(sql, self.in_transaction);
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

fn names(columns: &[sqlx::postgres::PgColumn]) -> Vec<String> {
    columns
        .iter()
        .map(|column| column.name().to_string())
        .collect()
}
