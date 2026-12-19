//! Builds the parts of a page query that depend on the engine: names, conditions and order.

use super::{Column, Filter, FilterOp, Sort};

fn postgres_cast(column: &Column, value: &str) -> String {
    // As a cast, "character" means a single one and would cut the value.
    let kind = match column.base_type.as_str() {
        "character" => "bpchar",
        other => other,
    };
    format!("CAST({value} AS {kind})")
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Dialect {
    Sqlite,
    Postgres,
    MySql,
}

impl Dialect {
    pub fn quote(self, name: &str) -> String {
        match self {
            Self::MySql => format!("`{}`", name.replace('`', "``")),
            Self::Sqlite | Self::Postgres => format!("\"{}\"", name.replace('"', "\"\"")),
        }
    }

    pub fn placeholder(self, index: usize) -> String {
        match self {
            Self::Postgres => format!("${index}"),
            Self::Sqlite | Self::MySql => "?".into(),
        }
    }

    /// The column as text, for searches and for types that cannot be compared.
    pub fn as_text(self, column: &str) -> String {
        match self {
            Self::Sqlite => column.to_string(),
            Self::Postgres => format!("{column}::text"),
            Self::MySql => format!("CAST({column} AS CHAR)"),
        }
    }

    fn distinct(self, column: &str, value: &str) -> String {
        match self {
            Self::Sqlite => format!("{column} IS NOT {value}"),
            Self::Postgres => format!("{column} IS DISTINCT FROM {value}"),
            Self::MySql => format!("NOT ({column} <=> {value})"),
        }
    }

    /// The two sides of a comparison. Values are sent as text: SQLite and MySQL convert them to
    /// the column's type themselves, PostgreSQL has to be told.
    pub fn sides(self, column: &Column, name: &str, value: String) -> (String, String) {
        let by_text = matches!(column.base_type.as_str(), "json" | "xml" | "point");
        match self {
            Self::Sqlite => (name.to_string(), value),
            _ if by_text => (self.as_text(name), value),
            // Compared with text, whole numbers become floating point and lose their last digits.
            Self::MySql if column.base_type.ends_with("int") => {
                (name.to_string(), format!("CAST({value} AS DECIMAL(65, 0))"))
            }
            Self::MySql => (name.to_string(), value),
            Self::Postgres => (name.to_string(), postgres_cast(column, &value)),
        }
    }

    /// A value as it is written into the column.
    pub fn stored(self, column: &Column, value: &Option<String>, placeholder: String) -> String {
        match self {
            Self::Postgres => postgres_cast(column, &placeholder),
            Self::MySql if column.base_type == "bit" => format!("CAST({placeholder} AS UNSIGNED)"),
            Self::MySql => placeholder,
            // Columns without a type keep text as text, also when it is a number.
            Self::Sqlite => {
                let untyped = matches!(
                    column.data_type.to_ascii_lowercase().as_str(),
                    "" | "blob" | "any"
                );
                let is_number = value
                    .as_deref()
                    .is_some_and(|text| text.trim() == text && text.parse::<f64>().is_ok());
                if untyped && is_number {
                    format!("CAST({placeholder} AS NUMERIC)")
                } else {
                    placeholder
                }
            }
        }
    }

    /// A value written into a statement that is shown, not run.
    pub fn literal(self, value: &str) -> String {
        let value = value.replace('\'', "''");
        match self {
            Self::MySql => format!("'{}'", value.replace('\\', "\\\\")),
            Self::Sqlite | Self::Postgres => format!("'{value}'"),
        }
    }

    fn like(self, column: &str, value: &str) -> String {
        let column = self.as_text(column);
        match self {
            Self::Sqlite => format!("{column} LIKE {value} ESCAPE '!'"),
            Self::Postgres => format!("{column} ILIKE {value} ESCAPE '!'"),
            Self::MySql => format!("{column} LIKE {value} ESCAPE '!'"),
        }
    }
}

pub fn find<'a>(columns: &'a [Column], name: &str) -> Result<&'a Column, String> {
    columns
        .iter()
        .find(|column| column.name == name)
        .ok_or_else(|| format!("There is no column named {name}"))
}

/// The WHERE part; values are returned for binding, never written into the SQL.
pub fn conditions(
    dialect: Dialect,
    columns: &[Column],
    filters: &[Filter],
) -> Result<(String, Vec<Option<String>>), String> {
    let mut parts = Vec::new();
    let mut values = Vec::new();
    for filter in filters {
        let column = find(columns, &filter.column)?;
        let name = dialect.quote(&column.name);
        let placeholder = dialect.placeholder(values.len() + 1);
        let escaped = || {
            filter
                .value
                .replace('!', "!!")
                .replace('%', "!%")
                .replace('_', "!_")
        };
        let compare = |operator: &str| {
            let (left, right) = dialect.sides(column, &name, placeholder.clone());
            format!("{left} {operator} {right}")
        };
        let (part, value) = match filter.op {
            FilterOp::Equals => (compare("="), Some(filter.value.clone())),
            FilterOp::NotEquals => {
                let (left, right) = dialect.sides(column, &name, placeholder.clone());
                (dialect.distinct(&left, &right), Some(filter.value.clone()))
            }
            FilterOp::Greater => (compare(">"), Some(filter.value.clone())),
            FilterOp::GreaterOrEqual => (compare(">="), Some(filter.value.clone())),
            FilterOp::Less => (compare("<"), Some(filter.value.clone())),
            FilterOp::LessOrEqual => (compare("<="), Some(filter.value.clone())),
            FilterOp::Contains => (
                dialect.like(&name, &placeholder),
                Some(format!("%{}%", escaped())),
            ),
            FilterOp::StartsWith => (
                dialect.like(&name, &placeholder),
                Some(format!("{}%", escaped())),
            ),
            FilterOp::IsNull => (format!("{name} IS NULL"), None),
            FilterOp::IsNotNull => (format!("{name} IS NOT NULL"), None),
        };
        parts.push(part);
        values.extend(value.map(Some));
    }
    if parts.is_empty() {
        return Ok((String::new(), values));
    }
    Ok((format!(" WHERE {}", parts.join(" AND ")), values))
}

pub fn order_by(dialect: Dialect, columns: &[Column], sort: &[Sort]) -> Result<String, String> {
    let mut parts = Vec::new();
    for entry in sort {
        find(columns, &entry.column)?;
        let direction = if entry.descending { "DESC" } else { "ASC" };
        parts.push(format!("{} {direction}", dialect.quote(&entry.column)));
    }
    if parts.is_empty() {
        return Ok(String::new());
    }
    Ok(format!(" ORDER BY {}", parts.join(", ")))
}
