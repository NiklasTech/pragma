//! Reads CSV files for an import into a table.

use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::modules::fs::validate_path;
use crate::modules::text_encoding;

const MAX_FILE_BYTES: u64 = 256 * 1024 * 1024;
const PREVIEW_ROWS: usize = 20;
const DELIMITERS: [char; 4] = [',', ';', '\t', '|'];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CsvPreview {
    pub delimiter: char,
    /// The first rows, the header among them if the file has one.
    pub rows: Vec<Vec<String>>,
    pub has_more: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CsvImport {
    pub path: String,
    pub delimiter: char,
    pub has_header: bool,
    /// Empty fields become NULL instead of empty text.
    pub empty_as_null: bool,
    /// Which field of the file goes into which column.
    pub fields: Vec<FieldMapping>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FieldMapping {
    pub column: String,
    pub field: usize,
}

fn read_text(path: &Path) -> Result<String, String> {
    let size = std::fs::metadata(path)
        .map_err(|error| format!("Cannot read {}: {error}", path.display()))?
        .len();
    if size > MAX_FILE_BYTES {
        return Err("This file is larger than 256 MB, which is too much for an import.".into());
    }
    let bytes =
        std::fs::read(path).map_err(|error| format!("Cannot read {}: {error}", path.display()))?;
    text_encoding::decode(&bytes, None).map(|decoded| decoded.text)
}

/// The separator that the first line has most of, outside of quotes.
fn find_delimiter(text: &str) -> char {
    let mut counts = [0_usize; DELIMITERS.len()];
    let mut quoted = false;
    for letter in text.chars() {
        match letter {
            '"' => quoted = !quoted,
            '\n' if !quoted => break,
            _ if quoted => {}
            _ => {
                if let Some(index) = DELIMITERS.iter().position(|item| *item == letter) {
                    counts[index] += 1;
                }
            }
        }
    }
    let mut best = 0;
    for (index, count) in counts.iter().enumerate() {
        if *count > counts[best] {
            best = index;
        }
    }
    DELIMITERS[best]
}

fn reader(text: &str, delimiter: char) -> Result<csv::Reader<&[u8]>, String> {
    let delimiter = u8::try_from(delimiter)
        .ok()
        .filter(u8::is_ascii)
        .ok_or("The separator has to be a single plain character.")?;
    Ok(csv::ReaderBuilder::new()
        .delimiter(delimiter)
        .has_headers(false)
        .flexible(true)
        .from_reader(text.as_bytes()))
}

pub fn preview(path: &str, delimiter: Option<char>) -> Result<CsvPreview, String> {
    let text = read_text(validate_path(path)?)?;
    let delimiter = delimiter.unwrap_or_else(|| find_delimiter(&text));
    let mut rows = Vec::new();
    let mut has_more = false;
    for record in reader(&text, delimiter)?.records() {
        let record = record.map_err(|error| error.to_string())?;
        if rows.len() > PREVIEW_ROWS {
            has_more = true;
            break;
        }
        rows.push(record.iter().map(str::to_string).collect());
    }
    if rows.is_empty() {
        return Err("This file is empty.".into());
    }
    Ok(CsvPreview {
        delimiter,
        rows,
        has_more,
    })
}

/// The rows to insert, with the fields in the order of `import.fields`.
pub fn rows(import: &CsvImport) -> Result<Vec<Vec<Option<String>>>, String> {
    if import.fields.is_empty() {
        return Err("Choose at least one column to import into.".into());
    }
    let text = read_text(validate_path(&import.path)?)?;
    let mut reader = reader(&text, import.delimiter)?;
    reader
        .records()
        .skip(usize::from(import.has_header))
        .map(|record| {
            let record = record.map_err(|error| error.to_string())?;
            Ok(import
                .fields
                .iter()
                .map(|mapping| {
                    record
                        .get(mapping.field)
                        .filter(|field| !(import.empty_as_null && field.is_empty()))
                        .map(str::to_string)
                })
                .collect())
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file(content: &[u8]) -> (tempfile::TempDir, String) {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("in.csv");
        std::fs::write(&path, content).unwrap();
        let path = path.to_string_lossy().into_owned();
        (folder, path)
    }

    #[test]
    fn finds_the_separator_and_shows_the_first_rows() {
        let (_folder, path) = file("\u{feff}\"a,b,c\";name\r\n1;\"x\ny\"\r\n2\r\n".as_bytes());
        let shown = preview(&path, None).unwrap();
        assert_eq!(shown.delimiter, ';');
        assert_eq!(shown.rows[0], ["a,b,c", "name"]);
        assert_eq!(shown.rows[1], ["1", "x\ny"]);
        assert_eq!(shown.rows[2], ["2"]);
        assert!(!shown.has_more);
        let (_folder, path) = file("a\n".repeat(100).as_bytes());
        assert!(preview(&path, None).unwrap().has_more);
        let (_folder, path) = file(b"");
        assert!(preview(&path, None).is_err());
    }

    #[test]
    fn maps_fields_to_columns() {
        let (_folder, path) = file(b"id,name,skip\n1,,x\n2,Ada\n");
        let mut import = CsvImport {
            path,
            delimiter: ',',
            has_header: true,
            empty_as_null: true,
            fields: vec![
                FieldMapping {
                    column: "name".into(),
                    field: 1,
                },
                FieldMapping {
                    column: "id".into(),
                    field: 0,
                },
            ],
        };
        let some = |text: &str| Some(text.to_string());
        assert_eq!(
            rows(&import).unwrap(),
            [[None, some("1")], [some("Ada"), some("2")]]
        );
        import.empty_as_null = false;
        assert_eq!(rows(&import).unwrap()[0][0], some(""));
        import.fields.clear();
        assert!(rows(&import).is_err());
    }
}
