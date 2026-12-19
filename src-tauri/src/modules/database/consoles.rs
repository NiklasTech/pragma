//! Consoles of one database: each keeps a connection of its own and runs one thing at a time.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Instant;

use tokio::sync::Mutex;

use super::rows::{Grid, RowSink};
use super::{message, StatementResult};

/// A connection that runs single statements and hands on what they return.
pub trait RunStatement {
    async fn run_statement(&mut self, sql: &str, sink: &mut dyn RowSink)
        -> Result<(), sqlx::Error>;

    /// Has the server read the statement without running it, which refuses several at once.
    async fn check_single(&mut self, sql: &str) -> Result<(), sqlx::Error>;
}

pub struct Console<C> {
    connection: Mutex<C>,
    canceled: Arc<AtomicBool>,
    /// How the server knows the connection, to cancel what it does.
    pub server_id: u64,
}

pub struct Consoles<C>(Mutex<HashMap<String, Arc<Console<C>>>>);

impl<C> Default for Consoles<C> {
    fn default() -> Self {
        Self(Mutex::default())
    }
}

/// The connection is unusable after these, so the next run starts with a new one.
fn is_broken(error: &sqlx::Error) -> bool {
    matches!(
        error,
        sqlx::Error::Io(_) | sqlx::Error::Tls(_) | sqlx::Error::Protocol(_)
    )
}

impl<C: RunStatement> Consoles<C> {
    pub async fn get(&self, id: &str) -> Option<Arc<Console<C>>> {
        self.0.lock().await.get(id).cloned()
    }

    pub async fn add(
        &self,
        id: &str,
        connection: C,
        canceled: Arc<AtomicBool>,
        server_id: u64,
    ) -> Arc<Console<C>> {
        let console = Arc::new(Console {
            connection: Mutex::new(connection),
            canceled,
            server_id,
        });
        self.0.lock().await.insert(id.to_string(), console.clone());
        console
    }

    pub async fn run(
        &self,
        id: &str,
        console: Arc<Console<C>>,
        statements: &[String],
        limit: usize,
    ) -> Result<Vec<StatementResult>, String> {
        let mut connection = console
            .connection
            .try_lock()
            .map_err(|_| "A query is still running here.".to_string())?;
        console.canceled.store(false, Ordering::Relaxed);
        let mut results = Vec::new();
        for sql in statements {
            let started = Instant::now();
            let mut grid = Grid::new(limit);
            let outcome = connection.run_statement(sql, &mut grid).await;
            let mut result = grid.result;
            result.duration_ms = started.elapsed().as_secs_f64() * 1000.0;
            if let Err(error) = outcome {
                if is_broken(&error) {
                    self.0.lock().await.remove(id);
                }
                result.error = Some(if console.canceled.load(Ordering::Relaxed) {
                    "Canceled".to_string()
                } else {
                    message(error)
                });
                results.push(result);
                break;
            }
            results.push(result);
        }
        Ok(results)
    }

    pub async fn check_single(&self, id: &str, sql: &str) -> Result<(), String> {
        let console = self.get(id).await.ok_or("The console is closed.")?;
        let mut connection = console.connection.lock().await;
        connection.check_single(sql).await.map_err(message)
    }

    /// Runs one statement and hands all its rows to `sink`.
    pub async fn read(
        &self,
        id: &str,
        console: Arc<Console<C>>,
        sql: &str,
        sink: &mut dyn RowSink,
    ) -> Result<(), String> {
        let mut connection = console
            .connection
            .try_lock()
            .map_err(|_| "A query is still running here.".to_string())?;
        console.canceled.store(false, Ordering::Relaxed);
        let outcome = connection.run_statement(sql, sink).await;
        if let Err(error) = outcome {
            if is_broken(&error) {
                self.0.lock().await.remove(id);
            }
            return Err(if console.canceled.load(Ordering::Relaxed) {
                "Canceled".to_string()
            } else {
                message(error)
            });
        }
        Ok(())
    }

    /// Marks the console as canceled and returns it, so the server can be told as well.
    pub async fn cancel(&self, id: &str) -> Option<Arc<Console<C>>> {
        let console = self.get(id).await?;
        console.canceled.store(true, Ordering::Relaxed);
        Some(console)
    }

    /// Takes the console out; its connection closes with the last use of it.
    pub async fn remove(&self, id: &str) -> Option<Arc<Console<C>>> {
        let console = self.0.lock().await.remove(id)?;
        console.canceled.store(true, Ordering::Relaxed);
        Some(console)
    }

    pub async fn remove_all(&self) -> Vec<Arc<Console<C>>> {
        let consoles: Vec<_> = self.0.lock().await.drain().map(|(_, item)| item).collect();
        for console in &consoles {
            console.canceled.store(true, Ordering::Relaxed);
        }
        consoles
    }
}

impl<C> Console<C> {
    pub fn is_running(&self) -> bool {
        self.connection.try_lock().is_err()
    }

    pub fn into_connection(self) -> C {
        self.connection.into_inner()
    }
}

fn first_word(sql: &str) -> String {
    sql.trim_start()
        .chars()
        .take_while(char::is_ascii_alphabetic)
        .collect::<String>()
        .to_ascii_lowercase()
}

/// Databases report a count for every statement, but only changes should show it.
pub fn changes_rows(sql: &str) -> bool {
    matches!(
        first_word(sql).as_str(),
        "insert" | "update" | "delete" | "replace" | "merge" | "with"
    )
}

/// Statements that return a table even when it is empty.
pub fn reads_rows(sql: &str) -> bool {
    matches!(
        first_word(sql).as_str(),
        "select" | "with" | "values" | "table" | "show"
    )
}

/// Whether an agent may run a statement without asking. The database itself refuses changes, as the
/// statement runs read-only; this leaves out what is not covered by that, such as writing files.
pub fn may_read(sql: &str) -> bool {
    let reads = reads_rows(sql)
        || matches!(
            first_word(sql).as_str(),
            "explain" | "describe" | "desc" | "pragma"
        );
    reads
        && !sql
            .split(|letter: char| !letter.is_ascii_alphanumeric())
            .any(|word| {
                word.eq_ignore_ascii_case("outfile") || word.eq_ignore_ascii_case("dumpfile")
            })
}

/// Whether something follows the first statement. SQLite would run that too, and its quoting is
/// simple enough to look for it here; servers are asked instead.
pub fn has_second_statement(sql: &str) -> bool {
    let bytes = sql.as_bytes();
    let mut index = 0;
    let mut ended = false;
    while index < bytes.len() {
        let rest = &sql[index..];
        if rest.starts_with("--") {
            index += rest.find('\n').unwrap_or(rest.len());
            continue;
        }
        if rest.starts_with("/*") {
            index += rest.find("*/").map_or(rest.len(), |end| end + 2);
            continue;
        }
        let byte = bytes[index];
        if byte == b';' {
            ended = true;
        } else if !byte.is_ascii_whitespace() {
            if ended {
                return true;
            }
            let close = match byte {
                b'\'' | b'"' | b'`' => Some(byte),
                b'[' => Some(b']'),
                _ => None,
            };
            if let Some(close) = close {
                // A doubled quote only ends one text and starts the next.
                index += 1;
                while index < bytes.len() && bytes[index] != close {
                    index += 1;
                }
            }
        }
        index += 1;
        while index < bytes.len() && !sql.is_char_boundary(index) {
            index += 1;
        }
    }
    false
}

/// Whether a statement can run a second time without changing anything. `WITH` can hold a change, so
/// any such word rules it out, even where it is only a name.
pub fn only_reads(sql: &str) -> bool {
    reads_rows(sql)
        && !sql
            .split(|letter: char| !letter.is_ascii_alphanumeric() && letter != '_')
            .any(|word| {
                ["insert", "update", "delete", "merge", "replace", "into"]
                    .iter()
                    .any(|change| word.eq_ignore_ascii_case(change))
            })
}

/// Whether a transaction is open after this statement, as far as the statement says so.
pub fn transaction_after(sql: &str, before: bool) -> bool {
    match first_word(sql).as_str() {
        "begin" | "start" => true,
        "commit" | "end" | "abort" => false,
        "rollback" => before && sql.to_ascii_lowercase().contains(" to "),
        _ => before,
    }
}
