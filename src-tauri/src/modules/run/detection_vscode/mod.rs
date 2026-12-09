//! Tasks from VS Code's `.vscode/tasks.json`: shell, process, npm, cargo and typescript tasks,
//! with the platform overrides and `${workspaceFolder}` and friends resolved.

use std::collections::HashMap;
use std::path::Path;

use serde_json::{Map, Value};

mod launch;

pub(crate) use launch::{launch_entries, LaunchEntry};

use super::detection::resolve_package_manager;
use super::detection_js::strip_json_comments;
use super::types::{RunConfig, RunKind};

const MAX_TASKS: usize = 50;
const DETECT: &str = ".vscode/tasks.json";

#[cfg(target_os = "macos")]
const PLATFORM: &str = "osx";
#[cfg(target_os = "windows")]
const PLATFORM: &str = "windows";
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
const PLATFORM: &str = "linux";

pub(super) fn detect_vscode_suggestions(workspace_root: &str) -> Vec<RunConfig> {
    let root = Path::new(workspace_root);
    let Ok(text) = std::fs::read_to_string(root.join(".vscode").join("tasks.json")) else {
        return Vec::new();
    };
    let clean = strip_trailing_commas(&strip_json_comments(&text));
    let Ok(Value::Object(doc)) = serde_json::from_str::<Value>(&clean) else {
        return Vec::new();
    };
    let doc = for_platform(&doc);
    let Some(tasks) = doc.get("tasks").and_then(Value::as_array) else {
        return Vec::new();
    };
    let defaults = doc.get("options").and_then(Value::as_object);
    let pm = resolve_package_manager(workspace_root);
    tasks
        .iter()
        .filter_map(Value::as_object)
        .filter_map(|task| convert(root, &for_platform(task), defaults, pm))
        .take(MAX_TASKS)
        .collect()
}

/// The object with its `osx`, `linux` or `windows` section laid over it, as VS Code does.
fn for_platform(object: &Map<String, Value>) -> Map<String, Value> {
    let mut merged = object.clone();
    if let Some(Value::Object(overrides)) = object.get(PLATFORM) {
        for (key, value) in overrides {
            merged.insert(key.clone(), value.clone());
        }
    }
    merged
}

fn convert(
    root: &Path,
    task: &Map<String, Value>,
    defaults: Option<&Map<String, Value>>,
    pm: &str,
) -> Option<RunConfig> {
    let kind = task
        .get("type")
        .and_then(Value::as_str)
        .unwrap_or("process");
    let options = task.get("options").and_then(Value::as_object).or(defaults);
    let mut cwd = options
        .and_then(|o| o.get("cwd"))
        .and_then(Value::as_str)
        .map(str::to_string);

    let command = match kind {
        "shell" | "process" => {
            let program = text_of(task.get("command")?)?;
            let args = task
                .get("args")
                .and_then(Value::as_array)
                .map(|args| args.iter().filter_map(text_of).collect::<Vec<_>>())
                .unwrap_or_default();
            std::iter::once(program)
                .chain(args.iter().map(|arg| quote(arg)))
                .collect::<Vec<_>>()
                .join(" ")
        }
        "npm" => {
            let script = task.get("script").and_then(Value::as_str)?;
            if let Some(path) = task.get("path").and_then(Value::as_str) {
                cwd = Some(format!(
                    "${{workspaceFolder}}/{}",
                    path.trim_end_matches('/')
                ));
            }
            format!("{pm} run {script}")
        }
        "cargo" => {
            let subcommand = task.get("command").and_then(Value::as_str)?;
            let args = task
                .get("args")
                .and_then(Value::as_array)
                .map(|args| args.iter().filter_map(text_of).collect::<Vec<_>>())
                .unwrap_or_default();
            std::iter::once(format!("cargo {subcommand}"))
                .chain(args.iter().map(|arg| quote(arg)))
                .collect::<Vec<_>>()
                .join(" ")
        }
        "typescript" => {
            let tsconfig = task.get("tsconfig").and_then(Value::as_str)?;
            let watch = task.get("option").and_then(Value::as_str) == Some("watch");
            format!(
                "{pm} exec tsc -p {}{}",
                quote(tsconfig),
                if watch { " --watch" } else { "" }
            )
        }
        _ => return None,
    };

    let label = task
        .get("label")
        .and_then(Value::as_str)
        .map(str::to_string)
        .or_else(|| match kind {
            "npm" => task
                .get("script")
                .and_then(Value::as_str)
                .map(|s| format!("npm: {s}")),
            _ => None,
        })
        .unwrap_or_else(|| command.clone());

    let command = resolve(&command, root)?;
    let cwd = match cwd {
        Some(cwd) => Some(project_relative(&resolve(&cwd, root)?, root)),
        None => None,
    };
    let mut env = HashMap::new();
    if let Some(vars) = options
        .and_then(|o| o.get("env"))
        .and_then(Value::as_object)
    {
        for (key, value) in vars {
            env.insert(key.clone(), resolve(value.as_str()?, root)?);
        }
    }

    Some(RunConfig {
        id: None,
        name: label.clone(),
        command,
        cwd,
        env,
        env_files: None,
        autostart: false,
        auto_restart: false,
        icon: Some("terminal".to_string()),
        detect: Some(DETECT.to_string()),
        debug: None,
        kind: Some(task_kind(task, &label)),
        depends_on: Vec::new(),
    })
}

/// Background tasks (watchers, servers) keep running; the test and build groups run once.
fn task_kind(task: &Map<String, Value>, label: &str) -> RunKind {
    if task.get("isBackground").and_then(Value::as_bool) == Some(true) {
        return RunKind::Server;
    }
    let group = match task.get("group") {
        Some(Value::String(group)) => Some(group.as_str()),
        Some(Value::Object(group)) => group.get("kind").and_then(Value::as_str),
        _ => None,
    };
    match group {
        Some("test" | "build") => RunKind::Task,
        _ => RunKind::for_name(label),
    }
}

/// A string, or the `value` of a `{ "value": ..., "quoting": ... }` argument.
fn text_of(value: &Value) -> Option<String> {
    match value {
        Value::String(text) => Some(text.clone()),
        Value::Object(object) => object
            .get("value")
            .and_then(Value::as_str)
            .map(str::to_string),
        _ => None,
    }
}

/// Quotes an argument with spaces or quotes for the user's shell.
fn quote(arg: &str) -> String {
    if !arg.is_empty() && !arg.contains(|c: char| c.is_whitespace() || c == '"' || c == '\'') {
        return arg.to_string();
    }
    if cfg!(windows) {
        format!("\"{}\"", arg.replace('"', "\\\""))
    } else {
        format!("'{}'", arg.replace('\'', "'\\''"))
    }
}

/// A folder inside the project as `${workspaceRoot}/...`, so the config survives a move.
fn project_relative(path: &str, root: &Path) -> String {
    let root_text = root.to_string_lossy();
    match path.strip_prefix(root_text.as_ref()) {
        Some(rest) if rest.is_empty() || rest.starts_with(['/', '\\']) => {
            format!("${{workspaceRoot}}{rest}")
        }
        _ => path.to_string(),
    }
}

/// Replaces VS Code's variables. A task with a variable that depends on the editor (`${file}`)
/// or asks the user (`${input:...}`) cannot run without VS Code and is left out.
fn resolve(text: &str, root: &Path) -> Option<String> {
    let root_text = root.to_string_lossy();
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(start) = rest.find("${") {
        out.push_str(&rest[..start]);
        let after = &rest[start + 2..];
        let end = after.find('}')?;
        let name = &after[..end];
        let value = match name {
            "workspaceFolder" | "workspaceRoot" | "cwd" => root_text.to_string(),
            "workspaceFolderBasename" => root.file_name()?.to_string_lossy().to_string(),
            "/" | "pathSeparator" => std::path::MAIN_SEPARATOR.to_string(),
            "userHome" => std::env::var(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).ok()?,
            _ => std::env::var(name.strip_prefix("env:")?).unwrap_or_default(),
        };
        out.push_str(&value);
        rest = &after[end + 1..];
    }
    out.push_str(rest);
    Some(out)
}

/// Removes commas before a closing `]` or `}` outside strings; VS Code allows them.
fn strip_trailing_commas(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut in_string = false;
    let mut index = 0;
    while index < chars.len() {
        let c = chars[index];
        if in_string {
            out.push(c);
            if c == '\\' {
                if let Some(next) = chars.get(index + 1) {
                    out.push(*next);
                    index += 1;
                }
            } else if c == '"' {
                in_string = false;
            }
        } else if c == '"' {
            in_string = true;
            out.push(c);
        } else if c == ',' {
            let next = chars[index + 1..].iter().find(|c| !c.is_whitespace());
            if !matches!(next, Some(']' | '}')) {
                out.push(c);
            }
        } else {
            out.push(c);
        }
        index += 1;
    }
    out
}

#[cfg(test)]
mod tests;
