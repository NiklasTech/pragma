//! Lets an agent look into the project's databases, as far as the user connected them.

use serde_json::{json, Value};

const DATABASE: &str =
    "The name of the database as database_list shows it. Can be left out when there is only one.";

pub fn definitions() -> Vec<Value> {
    vec![
        json!({
            "name": "database_list",
            "description": "List the databases the user connected in Pragma for this project (SQLite, PostgreSQL, MySQL, MariaDB) with their engine and address. Also names databases found in .env files and Docker that the user has not connected yet.",
            "inputSchema": { "type": "object", "properties": {} }
        }),
        json!({
            "name": "database_schema",
            "description": "Show the tables and views of a database with their columns and types. With a table: its columns, indexes, foreign keys and the SQL that creates it. Use this before writing a query or a migration.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "database": { "type": "string", "description": DATABASE },
                    "table": { "type": "string", "description": "A table or view, with its schema when that is not the default one, for example audit.log." }
                }
            }
        }),
        json!({
            "name": "database_query",
            "description": "Run one SQL statement that reads data, such as SELECT or EXPLAIN, and get its rows as text. It runs read-only, so changes are refused; use database_execute for those. Stops after 30 seconds.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "database": { "type": "string", "description": DATABASE },
                    "sql": { "type": "string", "description": "One statement in the dialect of the engine." },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 500, "description": "How many rows to return at most, 50 by default." }
                },
                "required": ["sql"]
            }
        }),
        json!({
            "name": "database_execute",
            "description": "Run SQL that changes data or tables. Always shows the user the SQL and asks first. Several statements run one after another and stop at the first error; wrap them in a transaction when they belong together.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "database": { "type": "string", "description": DATABASE },
                    "sql": { "type": "string", "description": "One or more statements in the dialect of the engine." }
                },
                "required": ["sql"]
            }
        }),
    ]
}
