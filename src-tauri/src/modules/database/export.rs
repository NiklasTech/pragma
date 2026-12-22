//! Writes rows to a file as CSV, JSON or INSERT statements, one row at a time.

use std::fs::File;
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};

use serde::Deserialize;

use super::filters::Dialect;
use super::rows::{RowSink, Value};
use crate::modules::fs::validate_path;

const ROWS_PER_INSERT: u64 = 100;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ExportFormat {
    Csv,
    Json,
    Sql,
}

pub struct FileSink {
    format: ExportFormat,
    dialect: Dialect,
    /// The table the INSERT statements name, already quoted.
    table: String,
    target: PathBuf,
    /// Written first and renamed at the end, so a failed export leaves no half file behind.
    part: PathBuf,
    file: BufWriter<File>,
    columns: Vec<String>,
    rows: u64,
    failed: Option<String>,
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn real(number: f64) -> Option<String> {
    serde_json::Number::from_f64(number).map(|number| number.to_string())
}

fn csv_field(text: &str) -> String {
    // Empty text is quoted, which tells it from NULL.
    if text.is_empty() || text.contains(['"', ',', '\n', '\r']) {
        format!("\"{}\"", text.replace('"', "\"\""))
    } else {
        text.to_string()
    }
}

fn csv_value(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        Value::Integer(number) => number.to_string(),
        Value::Real(number) => number.to_string(),
        Value::Text(text) => csv_field(text),
        Value::Blob(bytes) => format!("\\x{}", hex(bytes)),
    }
}

fn json_value(value: Value) -> serde_json::Value {
    match value {
        Value::Null => serde_json::Value::Null,
        Value::Integer(number) => number.into(),
        Value::Real(number) => serde_json::Number::from_f64(number)
            .map_or_else(|| number.to_string().into(), serde_json::Value::Number),
        Value::Text(text) => text.into(),
        Value::Blob(bytes) => format!("\\x{}", hex(&bytes)).into(),
    }
}

fn sql_value(dialect: Dialect, value: &Value) -> String {
    match value {
        Value::Null => "NULL".into(),
        Value::Integer(number) => number.to_string(),
        Value::Real(number) => {
            real(*number).unwrap_or_else(|| dialect.literal(&number.to_string()))
        }
        Value::Text(text) => dialect.literal(text),
        Value::Blob(bytes) => match dialect {
            Dialect::Postgres => format!("'\\x{}'", hex(bytes)),
            Dialect::Sqlite | Dialect::MySql => format!("x'{}'", hex(bytes)),
        },
    }
}

impl FileSink {
    pub fn create(
        path: &str,
        format: ExportFormat,
        dialect: Dialect,
        table: String,
    ) -> Result<Self, String> {
        let target = validate_path(path)?.to_path_buf();
        let mut name = target
            .file_name()
            .ok_or("The export needs a file name.")?
            .to_os_string();
        name.push(".part");
        let part = target.with_file_name(name);
        let file = File::create(&part)
            .map_err(|error| format!("Cannot write {}: {error}", part.display()))?;
        Ok(Self {
            format,
            dialect,
            table,
            target,
            part,
            file: BufWriter::new(file),
            columns: Vec::new(),
            rows: 0,
            failed: None,
        })
    }

    fn write(&mut self, text: &str) {
        if self.failed.is_none() {
            if let Err(error) = self.file.write_all(text.as_bytes()) {
                self.failed = Some(format!("Cannot write the file: {error}"));
            }
        }
    }

    /// Ends the file and puts it in its place; returns how many rows it holds.
    pub fn finish(mut self) -> Result<u64, String> {
        match self.format {
            ExportFormat::Csv => {}
            ExportFormat::Json if self.rows == 0 => self.write("[]\n"),
            ExportFormat::Json => self.write("\n]\n"),
            ExportFormat::Sql if self.rows == 0 => {}
            ExportFormat::Sql => self.write(";\n"),
        }
        let flushed = self
            .file
            .flush()
            .map_err(|error| format!("Cannot write the file: {error}"));
        let written = match self.failed.take() {
            Some(error) => Err(error),
            None => flushed,
        };
        written.and_then(|()| {
            std::fs::rename(&self.part, &self.target)
                .map_err(|error| format!("Cannot write {}: {error}", self.target.display()))
        })?;
        Ok(self.rows)
    }
}

impl Drop for FileSink {
    fn drop(&mut self) {
        // Gone already when the export was finished.
        let part: &Path = &self.part;
        let _ = std::fs::remove_file(part);
    }
}

impl RowSink for FileSink {
    fn columns(&mut self, names: Vec<String>) {
        if self.format == ExportFormat::Csv {
            let header: Vec<String> = names.iter().map(|name| csv_field(name)).collect();
            self.write(&format!("{}\r\n", header.join(",")));
        }
        self.columns = names;
    }

    fn wants_row(&mut self) -> bool {
        self.failed.is_none()
    }

    fn row(&mut self, values: Vec<Value>) {
        let text = match self.format {
            ExportFormat::Csv => {
                let fields: Vec<String> = values.iter().map(csv_value).collect();
                format!("{}\r\n", fields.join(","))
            }
            ExportFormat::Json => {
                let object: serde_json::Map<String, serde_json::Value> = self
                    .columns
                    .iter()
                    .cloned()
                    .zip(values.into_iter().map(json_value))
                    .collect();
                let start = if self.rows == 0 { "[\n  " } else { ",\n  " };
                format!("{start}{}", serde_json::Value::Object(object))
            }
            ExportFormat::Sql => {
                let values: Vec<String> = values
                    .iter()
                    .map(|value| sql_value(self.dialect, value))
                    .collect();
                let values = values.join(", ");
                if self.rows.is_multiple_of(ROWS_PER_INSERT) {
                    let end = if self.rows == 0 { "" } else { ";\n" };
                    let names: Vec<String> = self
                        .columns
                        .iter()
                        .map(|name| self.dialect.quote(name))
                        .collect();
                    let names = names.join(", ");
                    format!(
                        "{end}INSERT INTO {} ({names}) VALUES\n  ({values})",
                        self.table
                    )
                } else {
                    format!(",\n  ({values})")
                }
            }
        };
        self.write(&text);
        self.rows += 1;
    }

    fn affected(&mut self, _count: u64) {}
}

#[cfg(test)]
mod tests {
    use super::*;

    fn export(format: ExportFormat, rows: Vec<Vec<Value>>) -> String {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("out.txt");
        let table = Dialect::Sqlite.quote("my table");
        let mut sink =
            FileSink::create(&path.to_string_lossy(), format, Dialect::Sqlite, table).unwrap();
        sink.columns(vec!["id".into(), "na,me".into()]);
        let count = rows.len() as u64;
        for row in rows {
            assert!(sink.wants_row());
            sink.row(row);
        }
        assert_eq!(sink.finish().unwrap(), count);
        let files = std::fs::read_dir(folder.path()).unwrap().count();
        assert_eq!(files, 1);
        std::fs::read_to_string(path).unwrap()
    }

    fn rows() -> Vec<Vec<Value>> {
        vec![
            vec![Value::Integer(9_007_199_254_740_993), Value::Null],
            vec![Value::Real(1.5), Value::Text(String::new())],
            vec![
                Value::Blob(vec![0, 255]),
                Value::Text("a \"b\",\nO'c".into()),
            ],
        ]
    }

    #[test]
    fn writes_csv_that_tells_null_from_empty_text() {
        assert_eq!(
            export(ExportFormat::Csv, rows()),
            "id,\"na,me\"\r\n9007199254740993,\r\n1.5,\"\"\r\n\\x00ff,\"a \"\"b\"\",\nO'c\"\r\n"
        );
    }

    #[test]
    fn writes_json_with_whole_numbers() {
        let text = export(ExportFormat::Json, rows());
        assert!(text.contains("{\"id\":9007199254740993,\"na,me\":null}"));
        let parsed: Vec<serde_json::Value> = serde_json::from_str(&text).unwrap();
        assert_eq!(parsed[2]["na,me"], "a \"b\",\nO'c");
        assert_eq!(export(ExportFormat::Json, vec![]), "[]\n");
    }

    #[test]
    fn writes_insert_statements_in_groups() {
        let text = export(ExportFormat::Sql, rows());
        assert_eq!(
            text,
            "INSERT INTO \"my table\" (\"id\", \"na,me\") VALUES\n  (9007199254740993, NULL),\n  (1.5, ''),\n  (x'00ff', 'a \"b\",\nO''c');\n"
        );
        let many = vec![vec![Value::Integer(1), Value::Null]; 250];
        let text = export(ExportFormat::Sql, many);
        assert_eq!(text.matches("INSERT INTO").count(), 3);
        assert_eq!(text.matches(";\n").count(), 3);
    }

    #[test]
    fn leaves_nothing_behind_when_it_is_given_up() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("out.csv");
        std::fs::write(&path, "before").unwrap();
        let sink = FileSink::create(
            &path.to_string_lossy(),
            ExportFormat::Csv,
            Dialect::Sqlite,
            String::new(),
        );
        drop(sink.unwrap());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "before");
        assert_eq!(std::fs::read_dir(folder.path()).unwrap().count(), 1);
    }
}
