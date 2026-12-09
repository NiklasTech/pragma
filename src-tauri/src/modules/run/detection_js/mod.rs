//! Every script of a JavaScript or TypeScript project: the root `package.json`, each workspace
//! package of a monorepo (npm, yarn, pnpm, bun) and `deno.json` tasks.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use serde_json::Value;

use super::detection::resolve_package_manager;
use super::types::{RunConfig, RunKind};

const MAX_PACKAGES: usize = 50;
const MAX_SUGGESTIONS: usize = 150;

/// npm runs these itself around install, publish and version; nobody starts them by hand.
const LIFECYCLE_SCRIPTS: [&str; 11] = [
    "preinstall",
    "install",
    "postinstall",
    "prepare",
    "prepublish",
    "prepublishOnly",
    "prepack",
    "postpack",
    "preversion",
    "version",
    "postversion",
];

pub(super) fn detect_js_suggestions(workspace_root: &str) -> Vec<RunConfig> {
    let root = Path::new(workspace_root);
    let mut suggestions = Vec::new();

    if let Some(package) = read_json(&root.join("package.json")) {
        let pm = resolve_package_manager(workspace_root);
        suggestions.extend(script_suggestions(&package, pm, None));
        for dir in workspace_dirs(root, &package) {
            let Some(member) = read_json(&dir.join("package.json")) else {
                continue;
            };
            let Ok(relative) = dir.strip_prefix(root) else {
                continue;
            };
            let relative = relative.to_string_lossy().replace('\\', "/");
            let name = member
                .get("name")
                .and_then(Value::as_str)
                .map(str::to_string)
                .unwrap_or_else(|| relative.clone());
            suggestions.extend(script_suggestions(&member, pm, Some((&name, &relative))));
        }
    }

    suggestions.extend(deno_suggestions(root));
    suggestions.truncate(MAX_SUGGESTIONS);
    suggestions
}

/// A package's scripts, servers first; a workspace package's run in its own folder.
fn script_suggestions(package: &Value, pm: &str, member: Option<(&str, &str)>) -> Vec<RunConfig> {
    let Some(scripts) = package.get("scripts").and_then(Value::as_object) else {
        return Vec::new();
    };
    let detect = member.map_or_else(
        || "package.json".to_string(),
        |(_, dir)| format!("{dir}/package.json"),
    );
    let mut suggestions: Vec<RunConfig> = scripts
        .keys()
        .filter(|script| !is_lifecycle(script, scripts))
        .map(|script| {
            let (name, cwd) = match member {
                Some((package, dir)) => (
                    format!("{package}: {script}"),
                    Some(format!("${{workspaceRoot}}/{dir}")),
                ),
                None => (script.clone(), None),
            };
            RunConfig {
                id: None,
                name,
                command: format!("{pm} run {script}"),
                cwd,
                env: HashMap::new(),
                env_files: None,
                autostart: false,
                auto_restart: false,
                icon: Some("terminal".to_string()),
                detect: Some(detect.clone()),
                debug: None,
                kind: Some(RunKind::for_name(script)),
                depends_on: Vec::new(),
            }
        })
        .collect();
    suggestions.sort_by_key(|config| config.kind != Some(RunKind::Server));
    suggestions
}

/// Lifecycle scripts and the `pre`/`post` hooks npm runs around another script.
fn is_lifecycle(script: &str, scripts: &serde_json::Map<String, Value>) -> bool {
    LIFECYCLE_SCRIPTS.contains(&script)
        || ["pre", "post"].iter().any(|prefix| {
            script
                .strip_prefix(prefix)
                .is_some_and(|rest| !rest.is_empty() && scripts.contains_key(rest))
        })
}

/// The workspace package folders from `package.json` `workspaces` or `pnpm-workspace.yaml`.
fn workspace_dirs(root: &Path, package: &Value) -> Vec<PathBuf> {
    let mut patterns: Vec<String> = match package.get("workspaces") {
        Some(Value::Array(items)) => strings(items),
        Some(Value::Object(object)) => object
            .get("packages")
            .and_then(Value::as_array)
            .map(|items| strings(items))
            .unwrap_or_default(),
        _ => Vec::new(),
    };
    if let Ok(yaml) = std::fs::read_to_string(root.join("pnpm-workspace.yaml")) {
        patterns.extend(pnpm_workspace_packages(&yaml));
    }

    let mut dirs = Vec::new();
    for pattern in patterns {
        let pattern = pattern.trim_start_matches("./").trim_end_matches('/');
        if pattern.starts_with('!') || pattern.contains("node_modules") || pattern.contains("..") {
            continue;
        }
        let base = pattern
            .strip_suffix("/**")
            .or_else(|| pattern.strip_suffix("/*"));
        match base {
            Some(base) if !base.contains('*') => {
                let Ok(entries) = std::fs::read_dir(root.join(base)) else {
                    continue;
                };
                let mut found: Vec<PathBuf> = entries
                    .filter_map(Result::ok)
                    .map(|entry| entry.path())
                    .filter(|path| path.join("package.json").is_file())
                    .collect();
                found.sort();
                dirs.extend(found);
            }
            None if !pattern.contains('*') && !pattern.is_empty() => {
                let dir = root.join(pattern);
                if dir.join("package.json").is_file() {
                    dirs.push(dir);
                }
            }
            _ => {}
        }
    }
    dirs.dedup();
    dirs.truncate(MAX_PACKAGES);
    dirs
}

fn strings(items: &[Value]) -> Vec<String> {
    items
        .iter()
        .filter_map(Value::as_str)
        .map(str::to_string)
        .collect()
}

/// The entries of the `packages:` list in `pnpm-workspace.yaml`.
fn pnpm_workspace_packages(yaml: &str) -> Vec<String> {
    let mut packages = Vec::new();
    let mut in_packages = false;
    for line in yaml.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        if !line.starts_with(' ') && !line.starts_with('-') {
            in_packages = trimmed == "packages:";
            continue;
        }
        if let Some(item) = trimmed.strip_prefix('-').filter(|_| in_packages) {
            let item = item.split(" #").next().unwrap_or_default().trim();
            packages.push(item.trim_matches(['"', '\'']).to_string());
        }
    }
    packages
}

fn deno_suggestions(root: &Path) -> Vec<RunConfig> {
    let Some((file, config)) = ["deno.json", "deno.jsonc"].iter().find_map(|file| {
        let content = std::fs::read_to_string(root.join(file)).ok()?;
        let value = serde_json::from_str::<Value>(&strip_json_comments(&content)).ok()?;
        Some((*file, value))
    }) else {
        return Vec::new();
    };
    let Some(tasks) = config.get("tasks").and_then(Value::as_object) else {
        return Vec::new();
    };
    let mut suggestions: Vec<RunConfig> = tasks
        .keys()
        .map(|task| RunConfig {
            id: None,
            name: format!("deno {task}"),
            command: format!("deno task {task}"),
            cwd: None,
            env: HashMap::new(),
            env_files: None,
            autostart: false,
            auto_restart: false,
            icon: Some("terminal".to_string()),
            detect: Some(file.to_string()),
            debug: None,
            kind: Some(RunKind::for_name(task)),
            depends_on: Vec::new(),
        })
        .collect();
    suggestions.sort_by_key(|config| config.kind != Some(RunKind::Server));
    suggestions
}

/// Removes `//` and `/* */` comments outside strings, for `deno.jsonc` and VS Code files.
pub(super) fn strip_json_comments(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    let mut in_string = false;
    while let Some(c) = chars.next() {
        if in_string {
            out.push(c);
            if c == '\\' {
                if let Some(next) = chars.next() {
                    out.push(next);
                }
            } else if c == '"' {
                in_string = false;
            }
            continue;
        }
        match (c, chars.peek()) {
            ('"', _) => {
                in_string = true;
                out.push(c);
            }
            ('/', Some('/')) => {
                for next in chars.by_ref() {
                    if next == '\n' {
                        out.push('\n');
                        break;
                    }
                }
            }
            ('/', Some('*')) => {
                chars.next();
                let mut previous = ' ';
                for next in chars.by_ref() {
                    if previous == '*' && next == '/' {
                        break;
                    }
                    previous = next;
                }
            }
            _ => out.push(c),
        }
    }
    out
}

fn read_json(path: &Path) -> Option<Value> {
    serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()
}

#[cfg(test)]
mod tests;
