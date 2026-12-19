use std::time::{Duration, Instant};

use super::*;

const SETUP: &[&str] = &[
    "CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL, score REAL, note TEXT DEFAULT 'none', photo BLOB)",
    "CREATE TABLE \"odd \"\"name\" (a INTEGER, b TEXT, PRIMARY KEY (b, a))",
    "CREATE TABLE posts (id INTEGER PRIMARY KEY, author INTEGER REFERENCES users(id) ON DELETE CASCADE)",
    "CREATE UNIQUE INDEX users_name ON users (name)",
    "CREATE VIEW names AS SELECT name FROM users",
    "INSERT INTO users (id, name, score, photo) VALUES (1, 'Ada', 1.5, x'00ff'), (2, '50% off', NULL, NULL), (9007199254740993, 'Big', 3, NULL)",
];

fn run<F: std::future::Future<Output = ()>>(test: F) {
    tauri::async_runtime::block_on(test);
}

fn sql(text: &str) -> Vec<String> {
    vec![text.to_string()]
}

async fn open(id: &str, read_only: bool) -> tempfile::TempDir {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("test.db");
    std::fs::write(&path, "").unwrap();
    let path = path.to_string_lossy().into_owned();
    let spec = |read_only| ConnectionSpec::Sqlite {
        path: path.clone(),
        read_only,
    };
    connect(id, spec(false)).await.unwrap();
    let setup: Vec<String> = SETUP.iter().map(|part| part.to_string()).collect();
    let results = super::run(id, "setup", &setup, 10).await.unwrap();
    assert!(
        results.iter().all(|result| result.error.is_none()),
        "{results:?}"
    );
    if read_only {
        connect(id, spec(true)).await.unwrap();
    }
    folder
}

fn filter(column: &str, op: FilterOp, value: &str) -> Filter {
    Filter {
        column: column.into(),
        op,
        value: value.into(),
    }
}

#[test]
fn describes_tables_views_keys_and_indexes() {
    run(async {
        let _folder = open("describe", false).await;
        let schemas = schemas("describe").await.unwrap();
        let names: Vec<_> = schemas[0]
            .tables
            .iter()
            .map(|table| (table.name.as_str(), table.kind))
            .collect();
        assert_eq!(
            names,
            [
                ("names", TableKind::View),
                ("odd \"name", TableKind::Table),
                ("posts", TableKind::Table),
                ("users", TableKind::Table)
            ]
        );
        let odd = &schemas[0].tables[1];
        let keys: Vec<_> = odd
            .columns
            .iter()
            .map(|column| column.primary_key)
            .collect();
        assert_eq!(keys, [Some(2), Some(1)]);

        let users = table_details("describe", "main", "users").await.unwrap();
        assert!(users.indexes[0].unique);
        assert_eq!(users.indexes[0].columns, ["name"]);
        assert!(users.ddl.contains("CREATE UNIQUE INDEX users_name"));
        let posts = table_details("describe", "main", "posts").await.unwrap();
        assert_eq!(posts.foreign_keys[0].target_table, "users");
        assert_eq!(posts.foreign_keys[0].on_delete, "CASCADE");
        assert!(table_details("describe", "main", "missing").await.is_err());
        disconnect("describe").await;
        assert!(super::schemas("describe").await.is_err());
    });
}

#[test]
fn reads_pages_with_sort_and_filters() {
    run(async {
        let _folder = open("pages", false).await;
        let request = |limit, filters| PageRequest {
            limit,
            filters,
            sort: vec![Sort {
                column: "id".into(),
                descending: true,
            }],
            ..PageRequest::default()
        };
        let page = rows("pages", "main", "users", request(2, vec![]))
            .await
            .unwrap();
        assert!(page.has_more);
        // Too large for a JavaScript number, so it arrives as text with all its digits.
        assert_eq!(page.rows[0][0], Cell::Text("9007199254740993".into()));
        assert_eq!(page.rows[1][2], Cell::Null);

        let found = |op, column: &str, value: &str| {
            let filters = vec![filter(column, op, value)];
            async move { count("pages", "main", "users", &filters).await.unwrap() }
        };
        assert_eq!(found(FilterOp::Contains, "name", "0%").await, 1);
        assert_eq!(found(FilterOp::Contains, "name", "%").await, 1);
        assert_eq!(found(FilterOp::Greater, "id", "1").await, 2);
        assert_eq!(found(FilterOp::IsNull, "score", "").await, 1);
        assert_eq!(found(FilterOp::NotEquals, "score", "3").await, 2);

        let odd = rows("pages", "main", "odd \"name", request_all())
            .await
            .unwrap();
        assert_eq!(odd.columns, ["a", "b"]);
        let injected = vec![filter("name\" = '' OR 1=1 --", FilterOp::Equals, "")];
        assert!(rows("pages", "main", "users", request(5, injected))
            .await
            .is_err());
        disconnect("pages").await;
    });
}

fn request_all() -> PageRequest {
    PageRequest {
        limit: 100,
        ..PageRequest::default()
    }
}

#[test]
fn runs_statements_until_one_fails() {
    run(async {
        let _folder = open("console", false).await;
        let statements = [
            "UPDATE users SET note = 'x' WHERE id < 3",
            "SELECT id, photo FROM users",
            "SELECT id FROM users WHERE id = -1",
            "SELECT missing FROM users",
            "DELETE FROM users",
        ]
        .map(String::from);
        let results = super::run("console", "one", &statements, 2).await.unwrap();
        assert_eq!(results.len(), 4);
        assert_eq!(results[0].affected, Some(2));
        assert!(results[1].truncated && results[1].affected.is_none());
        assert_eq!(results[1].rows[0][1], Cell::blob(&[0, 255]));
        assert_eq!(results[2].columns, ["id"]);
        assert!(results[3]
            .error
            .as_deref()
            .unwrap()
            .contains("no such column"));
        assert_eq!(count("console", "main", "users", &[]).await.unwrap(), 3);
        disconnect("console").await;
    });
}

#[test]
fn a_console_keeps_its_transaction_and_rolls_back_when_closed() {
    run(async {
        let _folder = open("transaction", false).await;
        super::run("transaction", "one", &sql("BEGIN"), 10)
            .await
            .unwrap();
        super::run("transaction", "one", &sql("DELETE FROM users"), 10)
            .await
            .unwrap();
        let inside = super::run("transaction", "one", &sql("SELECT * FROM users"), 10)
            .await
            .unwrap();
        assert!(inside[0].rows.is_empty());
        assert_eq!(count("transaction", "main", "users", &[]).await.unwrap(), 3);
        close_console("transaction", "one").await;
        let after = super::run("transaction", "two", &sql("SELECT * FROM users"), 10)
            .await
            .unwrap();
        assert_eq!(after[0].rows.len(), 3);
        disconnect("transaction").await;
    });
}

#[test]
fn a_long_query_can_be_canceled() {
    run(async {
        let _folder = open("cancel", false).await;
        let endless = sql("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n) SELECT count(*) FROM n");
        let started = Instant::now();
        let (results, ()) = tokio::join!(super::run("cancel", "one", &endless, 10), async {
            tokio::time::sleep(Duration::from_millis(300)).await;
            assert!(super::run("cancel", "one", &sql("SELECT 1"), 1)
                .await
                .is_err());
            cancel("cancel", "one").await.unwrap();
        });
        assert_eq!(results.unwrap()[0].error.as_deref(), Some("Canceled"));
        assert!(started.elapsed() < Duration::from_secs(5));
        // The console works on afterwards.
        let next = super::run("cancel", "one", &sql("SELECT 1"), 1)
            .await
            .unwrap();
        assert!(next[0].error.is_none());
        disconnect("cancel").await;
    });
}

#[test]
fn read_only_refuses_changes() {
    run(async {
        let _folder = open("readonly", true).await;
        let results = super::run("readonly", "one", &sql("DELETE FROM users"), 10)
            .await
            .unwrap();
        assert!(results[0].error.as_deref().unwrap().contains("readonly"));
        assert_eq!(count("readonly", "main", "users", &[]).await.unwrap(), 3);
        disconnect("readonly").await;
    });
}

#[test]
fn refuses_files_that_are_no_database() {
    run(async {
        let folder = tempfile::tempdir().unwrap();
        let text = folder.path().join("notes.db");
        std::fs::write(&text, "this is only a text file").unwrap();
        let spec = |path: &std::path::Path| ConnectionSpec::Sqlite {
            path: path.to_string_lossy().into_owned(),
            read_only: false,
        };
        assert!(connect("text", spec(&text))
            .await
            .unwrap_err()
            .contains("not a SQLite database"));
        let missing = folder.path().join("missing.db");
        assert!(connect("missing", spec(&missing)).await.is_err());
        assert!(!missing.exists());
    });
}

#[test]
fn long_text_is_cut_at_a_character() {
    let Cell::Partial { preview, size, .. } = Cell::text("ä".repeat(40_000) + "x") else {
        panic!("expected a cut value");
    };
    assert_eq!(size, 80_001);
    assert_eq!(preview.len(), 64 * 1024);
}

#[test]
fn finds_databases_in_a_project_but_not_in_dependencies() {
    let folder = tempfile::tempdir().unwrap();
    let write = |path: &str, content: &[u8]| {
        let path = folder.path().join(path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, content).unwrap();
    };
    write(".gitignore", b"*.db");
    write("data/app.db", b"SQLite format 3\0rest");
    write("data/Thumbs.db", b"something else entirely");
    write("node_modules/x/cache.sqlite", b"SQLite format 3\0rest");
    let files = sqlite_files(&folder.path().to_string_lossy()).unwrap();
    assert_eq!(files.len(), 1);
    assert!(files[0].ends_with("app.db"));
}

fn part(column: &str, value: Option<&str>) -> Assignment {
    Assignment {
        column: column.into(),
        value: value.map(str::to_string),
    }
}

#[test]
fn saves_edits_together_or_not_at_all() {
    run(async {
        let _folder = open("edits", false).await;
        let key = || vec![part("id", Some("9007199254740993"))];
        let changes = vec![
            Change::Update {
                key: key(),
                set: vec![part("name", Some("O'Hara")), part("score", None)],
            },
            Change::Insert {
                values: vec![part("name", Some("New")), part("score", Some("4.5"))],
            },
        ];
        let shown = preview("edits", "main", "users", &changes).await.unwrap();
        assert_eq!(
            shown[0],
            "UPDATE \"users\" SET \"name\" = 'O''Hara', \"score\" = NULL WHERE \"id\" = '9007199254740993';"
        );
        apply("edits", "main", "users", &changes).await.unwrap();
        // The text arrives as a number, because the column is one.
        let stored = super::run(
            "edits",
            "one",
            &sql("SELECT typeof(score), note FROM users WHERE name = 'New'"),
            1,
        )
        .await
        .unwrap();
        assert_eq!(
            stored[0].rows[0],
            [Cell::Text("real".into()), Cell::Text("none".into())]
        );

        let broken = vec![
            Change::Delete { key: key() },
            Change::Insert {
                values: vec![part("name", Some("New"))],
            },
        ];
        let error = apply("edits", "main", "users", &broken).await.unwrap_err();
        assert!(error.contains("UNIQUE"), "{error}");
        assert_eq!(count("edits", "main", "users", &[]).await.unwrap(), 4);

        let odd = vec![Change::Insert {
            values: vec![part("a", Some("1")), part("b", Some("x"))],
        }];
        apply("edits", "main", "odd \"name", &odd).await.unwrap();
        let half = vec![Change::Delete {
            key: vec![part("b", Some("x"))],
        }];
        let error = apply("edits", "main", "odd \"name", &half)
            .await
            .unwrap_err();
        assert!(error.contains("key column a"), "{error}");
        disconnect("edits").await;
    });
}

#[test]
fn only_plain_queries_run_again_for_an_export() {
    use super::consoles::only_reads;
    assert!(only_reads("SELECT updated_at FROM a"));
    assert!(only_reads(" with x as (select 1) select * from x"));
    assert!(!only_reads(
        "WITH x AS (DELETE FROM a RETURNING *) SELECT * FROM x"
    ));
    assert!(!only_reads("SELECT * INTO b FROM a"));
    assert!(!only_reads("UPDATE a SET b = 1 RETURNING *"));
}

#[test]
fn long_values_can_be_read_in_full() {
    run(async {
        let _folder = open("long", false).await;
        let long = "x".repeat(100_000);
        let set = vec![Change::Update {
            key: vec![part("id", Some("1"))],
            set: vec![part("note", Some(&long))],
        }];
        apply("long", "main", "users", &set).await.unwrap();
        let key = [part("id", Some("1"))];
        let full = value("long", "main", "users", &key, "note").await.unwrap();
        assert_eq!(full.map(|text| text.len()), Some(100_000));
        disconnect("long").await;
    });
}

#[test]
fn exports_whole_values_and_imports_them_again() {
    run(async {
        let folder = open("files", false).await;
        let path = |name: &str| folder.path().join(name).to_string_lossy().into_owned();
        let long = "y".repeat(100_000);
        let change = vec![Change::Update {
            key: vec![part("id", Some("1"))],
            set: vec![part("note", Some(&long))],
        }];
        apply("files", "main", "users", &change).await.unwrap();
        let count = export_table(
            "files",
            "main",
            "users",
            PageRequest {
                filters: vec![filter("id", FilterOp::Less, "3")],
                ..PageRequest::default()
            },
            ExportFormat::Sql,
            &path("out.sql"),
        )
        .await;
        assert_eq!(count.unwrap(), 2);
        let inserts = std::fs::read_to_string(path("out.sql")).unwrap();
        assert!(inserts.contains(&long) && inserts.contains("x'00ff'"));
        let statements = ["DELETE FROM users WHERE id < 3".to_string(), inserts];
        let results = super::run("files", "one", &statements, 1).await.unwrap();
        assert_eq!(results[1].affected, Some(2), "{:?}", results[1].error);

        // Many rows, so they go in several statements; the last one is wrong.
        let mut rows = String::from("a;b\n");
        for number in 0..1_200 {
            rows.push_str(&format!("{number};row {number}\n"));
        }
        std::fs::write(path("good.csv"), &rows).unwrap();
        std::fs::write(path("bad.csv"), rows + "5;row 5\n").unwrap();
        let import = |name: &str| CsvImport {
            path: path(name),
            delimiter: ';',
            has_header: true,
            empty_as_null: false,
            fields: ["a", "b"]
                .iter()
                .enumerate()
                .map(|(field, column)| super::import::FieldMapping {
                    column: column.to_string(),
                    field,
                })
                .collect(),
        };
        let error = import_csv("files", "main", "odd \"name", import("bad.csv"))
            .await
            .unwrap_err();
        assert!(error.starts_with("Rows 1001 to 1201:"), "{error}");
        assert_eq!(
            super::count("files", "main", "odd \"name", &[])
                .await
                .unwrap(),
            0
        );
        let count = import_csv("files", "main", "odd \"name", import("good.csv")).await;
        assert_eq!(count.unwrap(), 1_200);
        disconnect("files").await;
    });
}

#[test]
fn agents_can_read_but_not_change() {
    run(async {
        let folder = open("agent", false).await;
        let copy = folder.path().join("copy.db");
        let found = read("agent", "SELECT name FROM users ORDER BY id; -- done", 2)
            .await
            .unwrap();
        assert!(found.truncated && found.rows.len() == 2);
        assert!(
            read("agent", "PRAGMA table_info(users)", 9)
                .await
                .unwrap()
                .rows
                .len()
                > 3
        );
        let write_copy = format!("SELECT 1; VACUUM INTO '{}'", copy.display());
        for sql in [
            "DELETE FROM users",
            "SELECT 1; DELETE FROM users",
            "SELECT ';' ; DELETE FROM users",
            "WITH x AS (SELECT 1) DELETE FROM users",
            "PRAGMA user_version = 7",
            "ATTACH 'other.db' AS other",
            &write_copy,
        ] {
            let refused = match read("agent", sql, 5).await {
                Err(_) => true,
                Ok(result) => result.error.is_some(),
            };
            assert!(refused, "{sql}");
        }
        assert!(!copy.exists());
        assert_eq!(count("agent", "main", "users", &[]).await.unwrap(), 3);
        disconnect("agent").await;
    });
}

#[test]
fn finds_a_second_statement_behind_text_and_comments() {
    use super::consoles::has_second_statement;
    for single in [
        "SELECT 1",
        "SELECT 1; ",
        "SELECT ';a' -- ; b",
        "SELECT 1; /* x; */ -- y",
        "SELECT 'it''s; ü' ;",
        "SELECT [a;b]",
    ] {
        assert!(!has_second_statement(single), "{single}");
    }
    for double in [
        "SELECT 1; SELECT 2",
        "SELECT 'a'';' ; x",
        "SELECT 1;;ü",
        "SELECT 1; /* */ DROP TABLE a",
    ] {
        assert!(has_second_statement(double), "{double}");
    }
}
