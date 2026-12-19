//! Turns edits of a table into statements: once with placeholders to run them, once with the
//! values written out to show them.

use serde::Deserialize;

use super::filters::{find, Dialect};
use super::Column;

/// A column with its new value; `None` is NULL.
#[derive(Debug, Clone, Deserialize)]
pub struct Assignment {
    pub column: String,
    pub value: Option<String>,
}

/// One edit of a table. `key` is the row's primary key as it was read.
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Change {
    Update {
        key: Vec<Assignment>,
        set: Vec<Assignment>,
    },
    /// Columns that are not named get their default.
    Insert {
        values: Vec<Assignment>,
    },
    Delete {
        key: Vec<Assignment>,
    },
}

pub struct Edit {
    pub sql: String,
    pub values: Vec<Option<String>>,
}

/// Collects values and says how they appear in the statement.
struct Values {
    dialect: Dialect,
    written_out: bool,
    values: Vec<Option<String>>,
}

impl Values {
    fn add(&mut self, value: &Option<String>) -> String {
        if self.written_out {
            return match value {
                Some(value) => self.dialect.literal(value),
                None => "NULL".into(),
            };
        }
        self.values.push(value.clone());
        self.dialect.placeholder(self.values.len())
    }
}

fn check_writable<'a>(columns: &'a [Column], name: &str) -> Result<&'a Column, String> {
    let column = find(columns, name)?;
    if column.generated {
        return Err(format!(
            "{name} is computed by the database and cannot be set."
        ));
    }
    Ok(column)
}

/// The condition that finds the row. It needs every column of the primary key, so it can never
/// mean more than one row.
pub fn key_condition(
    dialect: Dialect,
    columns: &[Column],
    key: &[Assignment],
    mut add: impl FnMut(&Option<String>) -> String,
) -> Result<String, String> {
    let mut keys: Vec<&Column> = columns
        .iter()
        .filter(|column| column.primary_key.is_some())
        .collect();
    if keys.is_empty() {
        return Err("This table has no primary key, so its rows cannot be told apart.".into());
    }
    keys.sort_by_key(|column| column.primary_key);
    let mut parts = Vec::new();
    for column in keys {
        let value = key
            .iter()
            .find(|part| part.column == column.name)
            .map(|part| &part.value)
            .filter(|value| value.is_some())
            .ok_or_else(|| format!("The key column {} is missing.", column.name))?;
        let (left, right) = dialect.sides(column, &dialect.quote(&column.name), add(value));
        parts.push(format!("{left} = {right}"));
    }
    Ok(parts.join(" AND "))
}

pub fn statement(
    dialect: Dialect,
    table: &str,
    columns: &[Column],
    change: &Change,
    written_out: bool,
) -> Result<Edit, String> {
    let mut values = Values {
        dialect,
        written_out,
        values: Vec::new(),
    };
    let sql = match change {
        Change::Update { key, set } => {
            if set.is_empty() {
                return Err("There is nothing to change.".into());
            }
            let mut parts = Vec::new();
            for assignment in set {
                let column = check_writable(columns, &assignment.column)?;
                let value = values.add(&assignment.value);
                let value = dialect.stored(column, &assignment.value, value);
                parts.push(format!("{} = {value}", dialect.quote(&column.name)));
            }
            let condition = key_condition(dialect, columns, key, |value| values.add(value))?;
            format!("UPDATE {table} SET {} WHERE {condition}", parts.join(", "))
        }
        Change::Insert { values: row } if row.is_empty() => match dialect {
            Dialect::MySql => format!("INSERT INTO {table} () VALUES ()"),
            Dialect::Sqlite | Dialect::Postgres => format!("INSERT INTO {table} DEFAULT VALUES"),
        },
        Change::Insert { values: row } => {
            let mut names = Vec::new();
            let mut parts = Vec::new();
            for assignment in row {
                let column = check_writable(columns, &assignment.column)?;
                let value = values.add(&assignment.value);
                names.push(dialect.quote(&column.name));
                parts.push(dialect.stored(column, &assignment.value, value));
            }
            format!(
                "INSERT INTO {table} ({}) VALUES ({})",
                names.join(", "),
                parts.join(", ")
            )
        }
        Change::Delete { key } => {
            let condition = key_condition(dialect, columns, key, |value| values.add(value))?;
            format!("DELETE FROM {table} WHERE {condition}")
        }
    };
    Ok(Edit {
        sql,
        values: values.values,
    })
}

/// How many rows go into one INSERT; engines limit the number of values in a statement.
pub fn rows_per_insert(columns: usize) -> usize {
    (30_000 / columns.max(1)).clamp(1, 500)
}

/// One INSERT for several rows with a value for each of `names`.
pub fn insert_many(
    dialect: Dialect,
    table: &str,
    columns: &[Column],
    names: &[&str],
    rows: &[Vec<Option<String>>],
) -> Result<Edit, String> {
    let targets: Vec<&Column> = names
        .iter()
        .map(|name| check_writable(columns, name))
        .collect::<Result<_, _>>()?;
    let mut values = Values {
        dialect,
        written_out: false,
        values: Vec::new(),
    };
    let rows: Vec<String> = rows
        .iter()
        .map(|row| {
            let parts: Vec<String> = targets
                .iter()
                .zip(row)
                .map(|(column, value)| {
                    let placeholder = values.add(value);
                    dialect.stored(column, value, placeholder)
                })
                .collect();
            format!("({})", parts.join(", "))
        })
        .collect();
    let names: Vec<String> = targets
        .iter()
        .map(|column| dialect.quote(&column.name))
        .collect();
    Ok(Edit {
        sql: format!(
            "INSERT INTO {table} ({}) VALUES {}",
            names.join(", "),
            rows.join(", ")
        ),
        values: values.values,
    })
}

/// The statements as the user sees them before they run.
pub fn preview(
    dialect: Dialect,
    table: &str,
    columns: &[Column],
    changes: &[Change],
) -> Result<Vec<String>, String> {
    changes
        .iter()
        .map(|change| {
            statement(dialect, table, columns, change, true).map(|edit| format!("{};", edit.sql))
        })
        .collect()
}

/// An edit has to reach exactly the row it was made for.
pub fn check_affected(change: &Change, affected: u64) -> Result<(), String> {
    match (change, affected) {
        (_, 1) => Ok(()),
        (Change::Insert { .. }, _) => Err("The row was not added.".into()),
        (_, 0) => Err(
            "A row you changed is not there any more. Nothing was saved; refresh and try again."
                .into(),
        ),
        _ => Err("An edit would have changed several rows. Nothing was saved.".into()),
    }
}
