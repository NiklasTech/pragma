use serde::Serialize;
use serde_json::Number;

/// Longer text is cut for display, so one huge value cannot stall the window.
const MAX_TEXT_BYTES: usize = 64 * 1024;
const BLOB_PREVIEW_BYTES: usize = 32;
/// Integers beyond this lose digits as JavaScript numbers and are sent as text.
const MAX_SAFE_INTEGER: i64 = (1 << 53) - 1;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(untagged)]
pub enum Cell {
    Null,
    Number(Number),
    Text(String),
    /// Binary data, or text too long to send whole.
    Partial {
        kind: PartialKind,
        preview: String,
        size: usize,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PartialKind {
    Text,
    Blob,
}

impl Cell {
    pub fn integer(value: i64) -> Self {
        if value.abs_diff(0) > MAX_SAFE_INTEGER as u64 {
            Self::Text(value.to_string())
        } else {
            Self::Number(value.into())
        }
    }

    pub fn real(value: f64) -> Self {
        Number::from_f64(value).map_or_else(|| Self::Text(value.to_string()), Self::Number)
    }

    pub fn text(mut value: String) -> Self {
        let size = value.len();
        if size <= MAX_TEXT_BYTES {
            return Self::Text(value);
        }
        let mut end = MAX_TEXT_BYTES;
        while !value.is_char_boundary(end) {
            end -= 1;
        }
        value.truncate(end);
        Self::Partial {
            kind: PartialKind::Text,
            preview: value,
            size,
        }
    }

    /// Binary data whose first bytes are already written as hex.
    pub fn blob_from_hex(hex: &str, size: usize) -> Self {
        Self::Partial {
            kind: PartialKind::Blob,
            preview: hex.chars().take(BLOB_PREVIEW_BYTES * 2).collect(),
            size,
        }
    }

    pub fn blob(value: &[u8]) -> Self {
        Self::Partial {
            kind: PartialKind::Blob,
            preview: value
                .iter()
                .take(BLOB_PREVIEW_BYTES)
                .map(|byte| format!("{byte:02x}"))
                .collect(),
            size: value.len(),
        }
    }
}
