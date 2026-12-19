//! Where the rows of a query go: into a result for the grid, or into a file.

use super::{Cell, StatementResult};

/// A value as the database gave it, whole.
#[derive(Debug, Clone, PartialEq)]
pub enum Value {
    Null,
    Integer(i64),
    Real(f64),
    Text(String),
    Blob(Vec<u8>),
}

impl Value {
    /// A number written as text; what is none stays text.
    pub fn integer(text: &str) -> Self {
        text.parse()
            .map_or_else(|_| Self::Text(text.into()), Self::Integer)
    }

    pub fn real(text: &str) -> Self {
        text.parse()
            .map_or_else(|_| Self::Text(text.into()), Self::Real)
    }

    pub fn blob_from_hex(hex: &str) -> Self {
        let digit = |byte: u8| (byte as char).to_digit(16);
        let bytes: Option<Vec<u8>> = hex
            .as_bytes()
            .chunks(2)
            .map(|pair| match pair {
                [high, low] => u8::try_from(digit(*high)? * 16 + digit(*low)?).ok(),
                _ => None,
            })
            .collect();
        bytes.map_or_else(|| Self::Text(hex.into()), Self::Blob)
    }
}

impl From<Value> for Cell {
    fn from(value: Value) -> Self {
        match value {
            Value::Null => Self::Null,
            Value::Integer(number) => Self::integer(number),
            Value::Real(number) => Self::real(number),
            Value::Text(text) => Self::text(text),
            Value::Blob(bytes) => Self::blob(&bytes),
        }
    }
}

pub trait RowSink: Send {
    /// Called once, before the first row or for a result without rows.
    fn columns(&mut self, names: Vec<String>);
    /// Whether one more row is welcome. A driver asks before it reads a row.
    fn wants_row(&mut self) -> bool;
    fn row(&mut self, values: Vec<Value>);
    /// How many rows a statement without a result changed.
    fn affected(&mut self, count: u64);
}

/// Collects the first rows for the grid.
pub struct Grid {
    limit: usize,
    pub result: StatementResult,
}

impl Grid {
    pub fn new(limit: usize) -> Self {
        Self {
            limit,
            result: StatementResult::default(),
        }
    }
}

impl RowSink for Grid {
    fn columns(&mut self, names: Vec<String>) {
        self.result.columns = names;
    }

    fn wants_row(&mut self) -> bool {
        let wants = self.result.rows.len() < self.limit;
        self.result.truncated |= !wants;
        wants
    }

    fn row(&mut self, values: Vec<Value>) {
        self.result
            .rows
            .push(values.into_iter().map(Cell::from).collect());
    }

    fn affected(&mut self, count: u64) {
        self.result.affected = Some(count);
    }
}
