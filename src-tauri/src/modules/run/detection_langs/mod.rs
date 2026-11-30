//! Run configuration suggestions for more ecosystems: Python project tools, Gradle and Maven,
//! .NET, Ruby and Rails, PHP with Composer and Laravel, Taskfile and Procfile.

use std::path::Path;

use toml_edit::DocumentMut;

use super::detection_tools::{first_existing, section_keys, suggestion};
use super::types::{RunConfig, RunKind};

const MAX_ENTRIES: usize = 30;
const TASKFILE_NAMES: [&str; 4] = [
    "Taskfile.yml",
    "Taskfile.yaml",
    "taskfile.yml",
    "taskfile.yaml",
];

pub(super) fn detect_language_suggestions(workspace_root: &str) -> Vec<RunConfig> {
    let root = Path::new(workspace_root);
    let mut suggestions = Vec::new();
    suggestions.extend(python(root));
    suggestions.extend(gradle(root));
    suggestions.extend(maven(root));
    suggestions.extend(dotnet(root));
    suggestions.extend(ruby(root));
    suggestions.extend(php(root));
    suggestions.extend(taskfile(root));
    suggestions.extend(procfile(root));
    suggestions
}

fn entry(name: String, command: String, detect: &str) -> RunConfig {
    suggestion(name, command, "terminal", detect, None)
}

fn with_kind(mut config: RunConfig, kind: RunKind) -> RunConfig {
    config.kind = Some(kind);
    config
}

/// A script run through a tool (`uv run serve`): its own name says whether it keeps running.
fn script(tool: &str, script: &str, detect: &str) -> RunConfig {
    let command = format!("{tool} {script}");
    with_kind(
        entry(command.clone(), command, detect),
        RunKind::for_name(script),
    )
}

/// The keys of a TOML table such as `tool.poetry.scripts`.
fn table_keys(doc: &DocumentMut, path: &[&str]) -> Vec<String> {
    let mut item = doc.as_item();
    for key in path {
        match item.get(key) {
            Some(next) => item = next,
            None => return Vec::new(),
        }
    }
    item.as_table_like()
        .map(|table| {
            table
                .iter()
                .map(|(key, _)| key.to_string())
                .take(MAX_ENTRIES)
                .collect()
        })
        .unwrap_or_default()
}

/// Scripts of `pyproject.toml` with the tool that runs them, and pytest, tox and nox.
fn python(root: &Path) -> Vec<RunConfig> {
    let doc = std::fs::read_to_string(root.join("pyproject.toml"))
        .ok()
        .and_then(|text| text.parse::<DocumentMut>().ok());
    let mut suggestions = Vec::new();

    if let Some(doc) = &doc {
        let uses = |lock: &str, tool: &str| {
            root.join(lock).is_file() || doc.get("tool").and_then(|t| t.get(tool)).is_some()
        };
        let runner = if root.join("uv.lock").is_file() {
            Some("uv run")
        } else if uses("poetry.lock", "poetry") {
            Some("poetry run")
        } else if uses("pdm.lock", "pdm") {
            Some("pdm run")
        } else {
            None
        };
        if let Some(runner) = runner {
            for name in table_keys(doc, &["project", "scripts"]) {
                suggestions.push(script(runner, &name, "pyproject.toml"));
            }
        }
        for name in table_keys(doc, &["tool", "poetry", "scripts"]) {
            let config = script("poetry run", &name, "pyproject.toml");
            if !suggestions.iter().any(|s| s.command == config.command) {
                suggestions.push(config);
            }
        }
        // `_` holds settings shared by all PDM scripts, not a script.
        for name in table_keys(doc, &["tool", "pdm", "scripts"]) {
            if name != "_" {
                suggestions.push(script("pdm run", &name, "pyproject.toml"));
            }
        }
        for name in table_keys(doc, &["tool", "hatch", "envs", "default", "scripts"]) {
            suggestions.push(script("hatch run", &name, "pyproject.toml"));
        }
        let pytest = doc
            .get("tool")
            .and_then(|tool| tool.get("pytest"))
            .is_some();
        if pytest || root.join("pytest.ini").is_file() || root.join("conftest.py").is_file() {
            let command = runner.map_or_else(|| "pytest".to_string(), |r| format!("{r} pytest"));
            suggestions.push(entry("pytest".to_string(), command, "pyproject.toml"));
        }
    } else if root.join("pytest.ini").is_file() {
        suggestions.push(entry(
            "pytest".to_string(),
            "pytest".to_string(),
            "pytest.ini",
        ));
    }

    if root.join("tox.ini").is_file() {
        suggestions.push(entry("tox".to_string(), "tox".to_string(), "tox.ini"));
    }
    if root.join("noxfile.py").is_file() {
        suggestions.push(entry("nox".to_string(), "nox".to_string(), "noxfile.py"));
    }
    suggestions
}

/// The wrapper script when the project has one, else the installed tool.
fn wrapper(root: &Path, script: &str, tool: &str) -> String {
    if !root.join(script).is_file() {
        return tool.to_string();
    }
    if cfg!(windows) {
        format!(r".\{script}.bat")
    } else {
        format!("./{script}")
    }
}

fn gradle(root: &Path) -> Vec<RunConfig> {
    let Some((file, build)) = first_existing(root, &["build.gradle.kts", "build.gradle"]) else {
        return Vec::new();
    };
    let gradle = wrapper(root, "gradlew", "gradle");
    let mut tasks = vec!["build", "test"];
    if build.contains("org.springframework.boot") {
        tasks.insert(0, "bootRun");
    } else if build.contains("application") {
        tasks.insert(0, "run");
    }
    tasks
        .into_iter()
        .map(|task| {
            let config = entry(format!("gradle {task}"), format!("{gradle} {task}"), file);
            if task == "bootRun" {
                with_kind(config, RunKind::Server)
            } else {
                config
            }
        })
        .collect()
}

fn maven(root: &Path) -> Vec<RunConfig> {
    let Ok(pom) = std::fs::read_to_string(root.join("pom.xml")) else {
        return Vec::new();
    };
    let mvn = wrapper(root, "mvnw", "mvn");
    let mut suggestions = Vec::new();
    if pom.contains("spring-boot-maven-plugin") {
        suggestions.push(with_kind(
            entry(
                "mvn spring-boot:run".to_string(),
                format!("{mvn} spring-boot:run"),
                "pom.xml",
            ),
            RunKind::Server,
        ));
    }
    for goal in ["test", "package"] {
        suggestions.push(entry(
            format!("mvn {goal}"),
            format!("{mvn} {goal}"),
            "pom.xml",
        ));
    }
    suggestions
}

/// `dotnet` commands for a solution or project file in the folder; run and watch need a project.
fn dotnet(root: &Path) -> Vec<RunConfig> {
    let Ok(entries) = std::fs::read_dir(root) else {
        return Vec::new();
    };
    let names: Vec<String> = entries
        .filter_map(Result::ok)
        .map(|e| e.file_name().to_string_lossy().to_string())
        .collect();
    let project = names
        .iter()
        .find(|n| n.ends_with(".csproj") || n.ends_with(".fsproj") || n.ends_with(".vbproj"));
    let solution = names
        .iter()
        .find(|n| n.ends_with(".sln") || n.ends_with(".slnx"));
    let Some(detect) = project.or(solution) else {
        return Vec::new();
    };
    let mut suggestions = Vec::new();
    if project.is_some() {
        suggestions.push(with_kind(
            entry(
                "dotnet watch".to_string(),
                "dotnet watch".to_string(),
                detect,
            ),
            RunKind::Server,
        ));
        suggestions.push(entry(
            "dotnet run".to_string(),
            "dotnet run".to_string(),
            detect,
        ));
    }
    for command in ["build", "test"] {
        suggestions.push(entry(
            format!("dotnet {command}"),
            format!("dotnet {command}"),
            detect,
        ));
    }
    suggestions
}

fn ruby(root: &Path) -> Vec<RunConfig> {
    if !root.join("Gemfile").is_file() {
        return Vec::new();
    }
    let mut suggestions = Vec::new();
    if root.join("bin/dev").is_file() {
        suggestions.push(with_kind(
            entry("bin/dev".to_string(), "bin/dev".to_string(), "bin/dev"),
            RunKind::Server,
        ));
    }
    if root.join("bin/rails").is_file() {
        suggestions.push(entry(
            "rails server".to_string(),
            "bin/rails server".to_string(),
            "bin/rails",
        ));
        suggestions.push(entry(
            "rails test".to_string(),
            "bin/rails test".to_string(),
            "bin/rails",
        ));
    }
    if root.join("Rakefile").is_file() {
        suggestions.push(entry(
            "rake".to_string(),
            "bundle exec rake".to_string(),
            "Rakefile",
        ));
    }
    suggestions
}

/// Composer scripts (without its `pre-`/`post-` event hooks) and Laravel's `artisan`.
fn php(root: &Path) -> Vec<RunConfig> {
    let mut suggestions = Vec::new();
    if root.join("artisan").is_file() {
        suggestions.push(with_kind(
            entry(
                "artisan serve".to_string(),
                "php artisan serve".to_string(),
                "artisan",
            ),
            RunKind::Server,
        ));
        suggestions.push(entry(
            "artisan test".to_string(),
            "php artisan test".to_string(),
            "artisan",
        ));
    }
    let composer = std::fs::read_to_string(root.join("composer.json"))
        .ok()
        .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok());
    if let Some(scripts) = composer
        .as_ref()
        .and_then(|c| c.get("scripts"))
        .and_then(|s| s.as_object())
    {
        for script in scripts
            .keys()
            .filter(|s| !s.starts_with("pre-") && !s.starts_with("post-"))
            .take(MAX_ENTRIES)
        {
            suggestions.push(entry(
                format!("composer {script}"),
                format!("composer run {script}"),
                "composer.json",
            ));
        }
    }
    suggestions
}

fn taskfile(root: &Path) -> Vec<RunConfig> {
    let Some((file, content)) = first_existing(root, &TASKFILE_NAMES) else {
        return Vec::new();
    };
    section_keys(&content, "tasks:")
        .into_iter()
        .map(|task| entry(format!("task {task}"), format!("task {task}"), file))
        .collect()
}

/// Each `name: command` line of a Procfile; its processes keep running.
fn procfile(root: &Path) -> Vec<RunConfig> {
    let Ok(content) = std::fs::read_to_string(root.join("Procfile")) else {
        return Vec::new();
    };
    content
        .lines()
        .filter(|line| !line.trim_start().starts_with('#'))
        .filter_map(|line| line.split_once(':'))
        .filter(|(name, command)| {
            !name.is_empty()
                && name
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-'))
                && !command.trim().is_empty()
        })
        .take(MAX_ENTRIES)
        .map(|(name, command)| {
            with_kind(
                entry(
                    format!("Procfile {name}"),
                    command.trim().to_string(),
                    "Procfile",
                ),
                RunKind::Server,
            )
        })
        .collect()
}

#[cfg(test)]
mod tests;
