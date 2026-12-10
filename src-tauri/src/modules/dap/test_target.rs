//! The command that runs one test under the debugger, with the runner the project uses: Vitest
//! or Jest from `node_modules`, pytest, `go test`, or the test binary `cargo test` builds.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::modules::workspace_trust::require_trusted;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DapTestRequest {
    pub workspace_root: String,
    pub file: String,
    pub name: String,
    /// `js`, `python`, `go` or `rust`.
    pub kind: String,
    /// The pytest class of a test method.
    #[serde(default)]
    pub scope: Option<String>,
}

/// What `dap_start` needs to debug the test.
#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct DapTestTarget {
    pub adapter: String,
    pub command: String,
    pub cwd: String,
}

#[tauri::command]
pub async fn dap_test_config(
    app: tauri::AppHandle,
    req: DapTestRequest,
) -> Result<DapTestTarget, String> {
    require_trusted(&app, &req.workspace_root, "debug a test")?;
    let root = std::fs::canonicalize(&req.workspace_root).map_err(|e| e.to_string())?;
    let file =
        std::fs::canonicalize(&req.file).map_err(|e| format!("Cannot open the test file: {e}"))?;
    if !file.starts_with(&root) {
        return Err("The test file is outside the project.".into());
    }
    let valid_name = |name: &str| !name.trim().is_empty() && !name.chars().any(char::is_control);
    if !valid_name(&req.name) || !req.scope.as_deref().map_or(true, valid_name) {
        return Err("The test has no usable name.".into());
    }
    match req.kind.as_str() {
        "js" => js_target(&root, &file, &req.name),
        "python" => Ok(python_target(&root, &file, &req.name, req.scope.as_deref())),
        "go" => go_target(&file, &req.name),
        "rust" => rust_target(&root, &file, &req.name).await,
        other => Err(format!("Pragma cannot debug {other} tests.")),
    }
}

fn js_target(root: &Path, file: &Path, name: &str) -> Result<DapTestTarget, String> {
    let dir = file.parent().ok_or("The test file has no folder.")?;
    let project = ancestors_within(dir, root)
        .find(|dir| dir.join("package.json").is_file())
        .unwrap_or(root);
    for runner in ["vitest", "jest"] {
        let Some(script) = ancestors_within(dir, root).find_map(|dir| runner_script(dir, runner))
        else {
            continue;
        };
        let pattern = regex_escape(name);
        let mut parts = vec!["node".to_string(), lossy(&script)];
        // A test paused in the debugger must not time out.
        if runner == "vitest" {
            parts.extend([
                "run".to_string(),
                lossy(file),
                "-t".to_string(),
                pattern,
                "--testTimeout=0".to_string(),
            ]);
        } else {
            parts.extend([
                lossy(file),
                "-t".to_string(),
                pattern,
                "--runInBand".to_string(),
                "--testTimeout=2147483647".to_string(),
            ]);
        }
        return Ok(DapTestTarget {
            adapter: "node".into(),
            command: join(&parts),
            cwd: lossy(project),
        });
    }
    Err("Found no Vitest or Jest in node_modules; install the project's dependencies.".into())
}

/// The script a runner's `bin` points to, from `node_modules/<runner>/package.json`.
fn runner_script(dir: &Path, runner: &str) -> Option<PathBuf> {
    let package = dir.join("node_modules").join(runner);
    let manifest: Value =
        serde_json::from_str(&std::fs::read_to_string(package.join("package.json")).ok()?).ok()?;
    let bin = match manifest.get("bin")? {
        Value::String(path) => path.clone(),
        Value::Object(bins) => bins.get(runner)?.as_str()?.to_string(),
        _ => return None,
    };
    let script = package.join(bin);
    script.is_file().then_some(script)
}

fn python_target(root: &Path, file: &Path, name: &str, scope: Option<&str>) -> DapTestTarget {
    let id = std::iter::once(lossy(file))
        .chain(scope.map(str::to_string))
        .chain(std::iter::once(name.to_string()))
        .collect::<Vec<_>>()
        .join("::");
    DapTestTarget {
        adapter: "python".into(),
        command: join(&[
            "python".into(),
            "-m".into(),
            "pytest".into(),
            id,
            "-q".into(),
        ]),
        cwd: lossy(root),
    }
}

fn go_target(file: &Path, name: &str) -> Result<DapTestTarget, String> {
    let dir = file.parent().ok_or("The test file has no folder.")?;
    Ok(DapTestTarget {
        adapter: "go".into(),
        command: join(&[
            "go".into(),
            "test".into(),
            ".".into(),
            "-run".into(),
            format!("^{}$", regex_escape(name)),
        ]),
        cwd: lossy(dir),
    })
}

async fn rust_target(root: &Path, file: &Path, name: &str) -> Result<DapTestTarget, String> {
    let dir = file.parent().ok_or("The test file has no folder.")?;
    let krate = ancestors_within(dir, root)
        .find(|dir| dir.join("Cargo.toml").is_file())
        .ok_or("The file belongs to no Cargo package.")?
        .to_path_buf();
    let output = crate::platform::new_tokio_command("cargo")
        .args(["test", "--no-run", "--message-format=json"])
        .current_dir(&krate)
        .output()
        .await
        .map_err(|e| format!("Could not run cargo: {e}"))?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let tail: Vec<&str> = stderr.lines().rev().take(6).collect();
        return Err(format!(
            "cargo test --no-run failed:\n{}",
            tail.into_iter().rev().collect::<Vec<_>>().join("\n")
        ));
    }
    let binary =
        pick_test_binary(&stdout, file).ok_or("cargo built no test binary for this file.")?;
    Ok(DapTestTarget {
        adapter: "lldb".into(),
        command: join(&[
            binary,
            name.to_string(),
            "--nocapture".into(),
            "--test-threads=1".into(),
        ]),
        cwd: lossy(&krate),
    })
}

/// The test binary for `file` from cargo's JSON messages: the target built from that very file
/// (an integration test), else the library's, else the first binary's.
pub(crate) fn pick_test_binary(messages: &str, file: &Path) -> Option<String> {
    let artifacts: Vec<Value> = messages
        .lines()
        .filter_map(|line| serde_json::from_str::<Value>(line).ok())
        .filter(|message| {
            message["reason"] == "compiler-artifact"
                && message["profile"]["test"] == true
                && message["executable"].is_string()
        })
        .collect();
    let kinds = |artifact: &Value, kind: &str| {
        artifact["target"]["kind"]
            .as_array()
            .is_some_and(|kinds| kinds.iter().any(|k| k == kind))
    };
    let executable = |artifact: &Value| artifact["executable"].as_str().map(str::to_string);
    artifacts
        .iter()
        .find(|a| a["target"]["src_path"].as_str().map(Path::new) == Some(file))
        .or_else(|| artifacts.iter().find(|a| kinds(a, "lib")))
        .or_else(|| artifacts.iter().find(|a| kinds(a, "bin")))
        .and_then(executable)
}

fn ancestors_within<'a>(start: &'a Path, root: &'a Path) -> impl Iterator<Item = &'a Path> {
    start
        .ancestors()
        .take_while(move |dir| dir.starts_with(root))
}

fn lossy(path: &Path) -> String {
    path.to_string_lossy().to_string()
}

/// A test name as a pattern that matches only itself.
fn regex_escape(name: &str) -> String {
    let mut out = String::with_capacity(name.len());
    for c in name.chars() {
        if "\\^$.|?*+()[]{}".contains(c) {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

/// A command line the debugger splits again: blanks need quotes, and a double quote inside
/// makes the part single-quoted.
fn join(parts: &[String]) -> String {
    parts
        .iter()
        .map(|part| {
            if part.contains('"') {
                format!("'{part}'")
            } else if part.is_empty() || part.contains(char::is_whitespace) || part.contains('\'') {
                format!("\"{part}\"")
            } else {
                part.clone()
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::modules::run::parse_command;

    fn write(path: &Path, text: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    #[test]
    fn vitest_runs_one_test_of_the_file_through_its_bin_script() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        write(&root.join("package.json"), "{}");
        write(
            &root.join("node_modules/vitest/package.json"),
            r#"{ "bin": { "vitest": "./vitest.mjs" } }"#,
        );
        write(&root.join("node_modules/vitest/vitest.mjs"), "");
        let file = root.join("src/sum.test.ts");
        write(&file, "");

        let target = js_target(root, &file, "adds (a + b)").unwrap();
        let (program, args) = parse_command(&target.command);
        assert_eq!(target.adapter, "node");
        assert_eq!(program, "node");
        assert_eq!(
            args,
            [
                lossy(
                    &root
                        .join("node_modules")
                        .join("vitest")
                        .join("./vitest.mjs")
                ),
                "run".to_string(),
                lossy(&file),
                "-t".to_string(),
                "adds \\(a \\+ b\\)".to_string(),
                "--testTimeout=0".to_string(),
            ]
        );
        assert_eq!(target.cwd, lossy(root));
    }

    #[test]
    fn jest_runs_in_band_and_a_missing_runner_says_so() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        write(
            &root.join("node_modules/jest/package.json"),
            r#"{ "bin": "./bin/jest.js" }"#,
        );
        write(&root.join("node_modules/jest/bin/jest.js"), "");
        let file = root.join("app/__tests__/a.test.js");
        write(&file, "");

        let (_, args) = parse_command(&js_target(root, &file, "works").unwrap().command);
        assert!(args.iter().any(|arg| arg == "--runInBand"));

        let empty = tempfile::tempdir().unwrap();
        let lone = empty.path().join("a.test.js");
        write(&lone, "");
        assert!(js_target(empty.path(), &lone, "x").is_err());
    }

    #[test]
    fn pytest_and_go_get_the_ids_their_runners_take() {
        let root = Path::new("/p");
        let python = python_target(
            root,
            Path::new("/p/tests/test_api.py"),
            "test_get",
            Some("TestUsers"),
        );
        assert_eq!(
            parse_command(&python.command).1,
            [
                "-m",
                "pytest",
                "/p/tests/test_api.py::TestUsers::test_get",
                "-q"
            ]
        );
        assert_eq!(python.cwd, "/p");

        let go = go_target(Path::new("/p/store/save_test.go"), "TestSave").unwrap();
        assert_eq!(go.command, "go test . -run ^TestSave$");
        assert_eq!(go.cwd, "/p/store");
    }

    #[test]
    fn picks_the_test_binary_of_the_file() {
        let messages = [
            r#"{"reason":"compiler-artifact","target":{"kind":["lib"],"src_path":"/c/src/lib.rs"},"profile":{"test":true},"executable":"/c/target/debug/deps/app-1"}"#,
            r#"{"reason":"compiler-artifact","target":{"kind":["test"],"src_path":"/c/tests/api.rs"},"profile":{"test":true},"executable":"/c/target/debug/deps/api-2"}"#,
            r#"{"reason":"compiler-artifact","target":{"kind":["lib"],"src_path":"/c/src/lib.rs"},"profile":{"test":false},"executable":null}"#,
            r#"{"reason":"build-finished","success":true}"#,
        ]
        .join("\n");
        assert_eq!(
            pick_test_binary(&messages, Path::new("/c/tests/api.rs")).as_deref(),
            Some("/c/target/debug/deps/api-2")
        );
        assert_eq!(
            pick_test_binary(&messages, Path::new("/c/src/store/mod.rs")).as_deref(),
            Some("/c/target/debug/deps/app-1")
        );
        assert_eq!(pick_test_binary("", Path::new("/c/src/lib.rs")), None);
    }
}
