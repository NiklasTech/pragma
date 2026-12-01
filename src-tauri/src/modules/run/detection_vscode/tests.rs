use super::*;

fn project(tasks: &str, files: &[&str]) -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join(".vscode")).unwrap();
    std::fs::write(dir.path().join(".vscode/tasks.json"), tasks).unwrap();
    for file in files {
        std::fs::write(dir.path().join(file), "").unwrap();
    }
    dir
}

fn detect(dir: &tempfile::TempDir) -> Vec<RunConfig> {
    detect_vscode_suggestions(dir.path().to_str().unwrap())
}

#[test]
fn reads_shell_process_and_npm_tasks_from_commented_json() {
    let dir = project(
        r#"{
          // VS Code writes comments and trailing commas
          "version": "2.0.0",
          "tasks": [
            {
              "label": "api: serve",
              "type": "shell",
              "command": "uvicorn",
              "args": ["app:main", "--reload", {"value": "my app", "quoting": "strong"}],
              "isBackground": true,
              "options": { "cwd": "${workspaceFolder}/api", "env": { "MODE": "dev" } },
            },
            /* a one-off */
            { "label": "unit tests", "type": "process", "command": "pytest", "group": "test" },
            { "type": "npm", "script": "build", "path": "web/", "group": { "kind": "build", "isDefault": true } },
          ],
        }"#,
        &["pnpm-lock.yaml"],
    );
    let found = detect(&dir);
    let rows: Vec<_> = found
        .iter()
        .map(|c| {
            (
                c.name.as_str(),
                c.command.as_str(),
                c.cwd.as_deref(),
                c.kind,
            )
        })
        .collect();
    let quoted = if cfg!(windows) {
        "\"my app\""
    } else {
        "'my app'"
    };
    assert_eq!(
        rows,
        [
            (
                "api: serve",
                format!("uvicorn app:main --reload {quoted}").as_str(),
                Some("${workspaceRoot}/api"),
                Some(RunKind::Server)
            ),
            ("unit tests", "pytest", None, Some(RunKind::Task)),
            (
                "npm: build",
                "pnpm run build",
                Some("${workspaceRoot}/web"),
                Some(RunKind::Task)
            ),
        ]
    );
    assert_eq!(found[0].env.get("MODE").map(String::as_str), Some("dev"));
    assert_eq!(found[0].detect.as_deref(), Some(".vscode/tasks.json"));
}

#[test]
fn resolves_variables_and_leaves_out_tasks_that_need_the_editor() {
    let dir = project(
        r#"{ "tasks": [
          { "label": "lint", "type": "shell", "command": "${workspaceFolder}/bin/lint ${workspaceFolderBasename}" },
          { "label": "this file", "type": "shell", "command": "node ${file}" },
          { "label": "ask", "type": "shell", "command": "deploy ${input:target}" },
          { "label": "gulp", "type": "gulp", "task": "default" },
          { "label": "only deps", "dependsOn": ["lint"] }
        ] }"#,
        &[],
    );
    let root = dir.path().to_string_lossy().to_string();
    let base = dir
        .path()
        .file_name()
        .unwrap()
        .to_string_lossy()
        .to_string();
    let found = detect(&dir);
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].command, format!("{root}/bin/lint {base}"));
}

#[test]
fn the_platform_section_overrides_the_task() {
    let dir = project(
        r#"{ "tasks": [ {
          "label": "open docs", "type": "shell", "command": "xdg-open docs",
          "osx": { "command": "open docs" },
          "windows": { "command": "start docs" }
        } ] }"#,
        &[],
    );
    let expected = if cfg!(target_os = "macos") {
        "open docs"
    } else if cfg!(windows) {
        "start docs"
    } else {
        "xdg-open docs"
    };
    assert_eq!(detect(&dir)[0].command, expected);
}

#[test]
fn cargo_and_typescript_tasks_become_commands() {
    let dir = project(
        r#"{ "tasks": [
          { "type": "cargo", "command": "test", "args": ["--workspace"], "label": "rust: cargo test" },
          { "type": "typescript", "tsconfig": "tsconfig.json", "option": "watch", "label": "tsc: watch" }
        ] }"#,
        &[],
    );
    let found: Vec<_> = detect(&dir)
        .into_iter()
        .map(|c| (c.command, c.kind))
        .collect();
    assert_eq!(
        found,
        [
            ("cargo test --workspace".to_string(), Some(RunKind::Task)),
            (
                "npm exec tsc -p tsconfig.json --watch".to_string(),
                Some(RunKind::Server)
            ),
        ]
    );
}

#[test]
fn no_or_broken_tasks_file_gives_nothing() {
    let empty = tempfile::tempdir().unwrap();
    assert!(detect_vscode_suggestions(empty.path().to_str().unwrap()).is_empty());
    assert!(detect(&project("{ not json", &[])).is_empty());
}

#[test]
fn trailing_commas_inside_strings_stay() {
    assert_eq!(
        strip_trailing_commas(r#"{"a": "x, }", "b": [1, 2,], }"#),
        r#"{"a": "x, }", "b": [1, 2] }"#
    );
}
