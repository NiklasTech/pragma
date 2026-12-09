//! Debug configurations from VS Code's `.vscode/launch.json`, turned into the command lines and
//! debug blocks Pragma's debugger starts. A configuration Pragma cannot run keeps its reason.

use std::collections::HashMap;
use std::path::Path;

use serde::Serialize;
use serde_json::{Map, Value};

use super::super::detection_js::strip_json_comments;
use super::super::types::{DebugConfig, RunConfig, RunKind};
use super::{for_platform, project_relative, strip_trailing_commas};

const DETECT: &str = ".vscode/launch.json";
const MAX_CONFIGS: usize = 50;

/// One configuration of `launch.json`: what to start, or why Pragma cannot.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchEntry {
    pub name: String,
    pub config: Option<RunConfig>,
    /// The task that runs first, by its label in `tasks.json`.
    pub pre_launch_task: Option<String>,
    pub reason: Option<String>,
}

/// Where the variables point: the project and the file open in the editor.
struct Context<'a> {
    root: &'a Path,
    file: Option<&'a Path>,
}

pub(crate) fn launch_entries(workspace_root: &str, active_file: Option<&str>) -> Vec<LaunchEntry> {
    let root = Path::new(workspace_root);
    let Ok(text) = std::fs::read_to_string(root.join(".vscode").join("launch.json")) else {
        return Vec::new();
    };
    let clean = strip_trailing_commas(&strip_json_comments(&text));
    let Ok(Value::Object(doc)) = serde_json::from_str::<Value>(&clean) else {
        return Vec::new();
    };
    let context = Context {
        root,
        file: active_file.map(Path::new),
    };
    let configurations = doc
        .get("configurations")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_object)
        .map(|raw| entry(&for_platform(raw), &context));
    let compounds = doc
        .get("compounds")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|compound| compound.get("name").and_then(Value::as_str))
        .map(|name| LaunchEntry {
            name: name.to_string(),
            config: None,
            pre_launch_task: None,
            reason: Some("Starts several sessions at once; Pragma debugs one at a time.".into()),
        });
    configurations.chain(compounds).take(MAX_CONFIGS).collect()
}

fn entry(raw: &Map<String, Value>, context: &Context<'_>) -> LaunchEntry {
    let name = string(raw, "name").unwrap_or("Unnamed").to_string();
    let pre_launch_task = string(raw, "preLaunchTask").map(str::to_string);
    match convert(raw, &name, context) {
        Ok(config) => LaunchEntry {
            name,
            config: Some(config),
            pre_launch_task,
            reason: None,
        },
        Err(reason) => LaunchEntry {
            name,
            config: None,
            pre_launch_task,
            reason: Some(reason),
        },
    }
}

fn convert(
    raw: &Map<String, Value>,
    name: &str,
    context: &Context<'_>,
) -> Result<RunConfig, String> {
    let kind = string(raw, "type").unwrap_or_default();
    let adapter = match kind {
        "node" | "pwa-node" => "node",
        "python" | "debugpy" => "python",
        "go" => "go",
        "lldb" => "lldb",
        "java" => "java",
        "node-terminal" => return Err("Runs a command in VS Code's terminal.".into()),
        "" => return Err("Has no type.".into()),
        other => return Err(format!("Pragma has no debugger for type \"{other}\".")),
    };
    let request = string(raw, "request").unwrap_or("launch");
    if request != "launch" && request != "attach" {
        return Err(format!("Unknown request \"{request}\"."));
    }

    let text = |key: &str| -> Result<Option<String>, String> {
        string(raw, key).map(|t| resolve(t, context)).transpose()
    };
    let args = strings(raw.get("args"), context)?;
    let mut debug = DebugConfig {
        adapter: adapter.to_string(),
        request: Some(request.to_string()),
        ..DebugConfig::default()
    };

    let command = if request == "attach" {
        attach_target(adapter, raw, context, &mut debug)?;
        String::new()
    } else {
        let parts = match adapter {
            "node" => node_command(raw, context, &args)?,
            "python" => python_command(raw, context, &args)?,
            "go" => go_command(raw, context, &args)?,
            "lldb" => {
                if raw.contains_key("cargo") {
                    return Err("Builds with cargo first; set program to the built binary.".into());
                }
                let program = text("program")?.ok_or("Has no program.")?;
                std::iter::once(program).chain(args).collect()
            }
            _ => java_command(raw, context, &args)?,
        };
        join(&parts)
    };

    let cwd = text("cwd")?.map(|cwd| project_relative(&cwd, context.root));
    let mut env = HashMap::new();
    if let Some(vars) = raw.get("env").and_then(Value::as_object) {
        for (key, value) in vars {
            if let Some(value) = value.as_str() {
                env.insert(key.clone(), resolve(value, context)?);
            }
        }
    }

    Ok(RunConfig {
        id: None,
        name: name.to_string(),
        command,
        cwd,
        env,
        // VS Code loads no `.env` unless `envFile` names one.
        env_files: Some(text("envFile")?.into_iter().collect()),
        autostart: false,
        auto_restart: false,
        icon: Some("bug".to_string()),
        detect: Some(DETECT.to_string()),
        debug: Some(debug),
        kind: Some(RunKind::Task),
        depends_on: Vec::new(),
    })
}

fn node_command(
    raw: &Map<String, Value>,
    context: &Context<'_>,
    args: &[String],
) -> Result<Vec<String>, String> {
    let runtime = string(raw, "runtimeExecutable")
        .map(|t| resolve(t, context))
        .transpose()?;
    let program = string(raw, "program")
        .map(|t| resolve(t, context))
        .transpose()?;
    if runtime.is_none() && program.is_none() {
        return Err("Has neither program nor runtimeExecutable.".into());
    }
    let mut parts = vec![runtime.unwrap_or_else(|| "node".to_string())];
    parts.extend(strings(raw.get("runtimeArgs"), context)?);
    parts.extend(program);
    parts.extend(args.iter().cloned());
    Ok(parts)
}

fn python_command(
    raw: &Map<String, Value>,
    context: &Context<'_>,
    args: &[String],
) -> Result<Vec<String>, String> {
    let python = string(raw, "python")
        .map(|t| resolve(t, context))
        .transpose()?
        .unwrap_or_else(|| "python".to_string());
    let mut parts = vec![python];
    if let Some(module) = string(raw, "module") {
        parts.extend(["-m".to_string(), resolve(module, context)?]);
    } else {
        parts.push(resolve(
            string(raw, "program").ok_or("Has no program or module.")?,
            context,
        )?);
    }
    parts.extend(args.iter().cloned());
    Ok(parts)
}

fn go_command(
    raw: &Map<String, Value>,
    context: &Context<'_>,
    args: &[String],
) -> Result<Vec<String>, String> {
    let program = resolve(string(raw, "program").ok_or("Has no program.")?, context)?;
    let flags: Vec<String> = string(raw, "buildFlags")
        .map(|flags| resolve(flags, context))
        .transpose()?
        .map(|flags| flags.split_whitespace().map(str::to_string).collect())
        .unwrap_or_default();
    let mut parts = match string(raw, "mode").unwrap_or("debug") {
        "debug" | "auto" => vec!["go".to_string(), "run".to_string()],
        "test" => vec!["go".to_string(), "test".to_string()],
        "exec" => {
            return Ok(std::iter::once(program)
                .chain(args.iter().cloned())
                .collect())
        }
        other => return Err(format!("Go mode \"{other}\" is not supported.")),
    };
    parts.extend(flags);
    parts.push(program);
    parts.extend(args.iter().cloned());
    Ok(parts)
}

fn java_command(
    raw: &Map<String, Value>,
    context: &Context<'_>,
    args: &[String],
) -> Result<Vec<String>, String> {
    let main_class = resolve(
        string(raw, "mainClass").ok_or("Has no mainClass.")?,
        context,
    )?;
    let mut parts = vec!["java".to_string()];
    parts.extend(match raw.get("vmArgs") {
        Some(Value::String(vm_args)) => resolve(vm_args, context)?
            .split_whitespace()
            .map(str::to_string)
            .collect(),
        other => strings(other, context)?,
    });
    let class_paths = strings(raw.get("classPaths"), context)?;
    if !class_paths.is_empty() {
        let separator = if cfg!(windows) { ";" } else { ":" };
        parts.extend(["-cp".to_string(), class_paths.join(separator)]);
    }
    parts.push(main_class);
    parts.extend(args.iter().cloned());
    Ok(parts)
}

fn attach_target(
    adapter: &str,
    raw: &Map<String, Value>,
    context: &Context<'_>,
    debug: &mut DebugConfig,
) -> Result<(), String> {
    let port = |value: Option<&Value>| -> Result<Option<u16>, String> {
        match value {
            None => Ok(None),
            Some(Value::Number(n)) => n
                .as_u64()
                .and_then(|n| u16::try_from(n).ok())
                .map(Some)
                .ok_or_else(|| "Has an invalid port.".to_string()),
            Some(Value::String(text)) => resolve(text, context)?
                .parse()
                .map(Some)
                .map_err(|_| "Has an invalid port.".to_string()),
            Some(_) => Err("Has an invalid port.".into()),
        }
    };
    let host = |key: &str, from: &Map<String, Value>| {
        string(from, key).map(|t| resolve(t, context)).transpose()
    };
    match adapter {
        "node" => {
            if raw.contains_key("processId") {
                return Err("Attaching to Node by process id is not supported; use a port.".into());
            }
            debug.host = host("address", raw)?;
            debug.port = port(raw.get("port"))?;
        }
        "python" => {
            let connect = raw.get("connect").and_then(Value::as_object).unwrap_or(raw);
            if connect.get("port").is_none() {
                return Err("Attaching to Python needs connect.port.".into());
            }
            debug.host = host("host", connect)?;
            debug.port = port(connect.get("port"))?;
        }
        "lldb" => {
            let pid = match raw.get("pid") {
                Some(Value::Number(n)) => n.as_u64().and_then(|p| u32::try_from(p).ok()),
                Some(Value::String(text)) => resolve(text, context)?.parse().ok(),
                _ => None,
            };
            debug.process_id = Some(pid.ok_or("Attaching with lldb needs a pid.")?);
        }
        "java" => {
            debug.host = host("hostName", raw)?;
            debug.port = port(raw.get("port"))?;
        }
        _ => return Err("The go debugger in Pragma launches programs only.".into()),
    }
    Ok(())
}

fn string<'a>(raw: &'a Map<String, Value>, key: &str) -> Option<&'a str> {
    raw.get(key).and_then(Value::as_str)
}

/// A string array (or a single string) with its variables resolved.
fn strings(value: Option<&Value>, context: &Context<'_>) -> Result<Vec<String>, String> {
    match value {
        Some(Value::Array(items)) => items
            .iter()
            .filter_map(Value::as_str)
            .map(|item| resolve(item, context))
            .collect(),
        Some(Value::String(item)) => Ok(vec![resolve(item, context)?]),
        _ => Ok(Vec::new()),
    }
}

/// A command line the debugger splits again; arguments with blanks get double quotes.
fn join(parts: &[String]) -> String {
    parts
        .iter()
        .map(|part| {
            if part.is_empty() || part.contains(char::is_whitespace) {
                format!("\"{part}\"")
            } else {
                part.clone()
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// Replaces VS Code's variables, or says which one Pragma cannot fill in.
fn resolve(text: &str, context: &Context<'_>) -> Result<String, String> {
    let root = context.root;
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(start) = rest.find("${") {
        out.push_str(&rest[..start]);
        let after = &rest[start + 2..];
        let end = after
            .find('}')
            .ok_or_else(|| format!("Has an unclosed variable in \"{text}\"."))?;
        let name = &after[..end];
        out.push_str(&variable(name, root, context.file)?);
        rest = &after[end + 1..];
    }
    out.push_str(rest);
    Ok(out)
}

fn variable(name: &str, root: &Path, file: Option<&Path>) -> Result<String, String> {
    let lossy = |path: &Path| path.to_string_lossy().to_string();
    let needs_file = || format!("Needs a file open in the editor for ${{{name}}}.");
    let file_part = |part: fn(&Path, &Path) -> Option<String>| {
        file.and_then(|file| part(file, root))
            .ok_or_else(needs_file)
    };
    Ok(match name.split_once(':').map_or(name, |(head, _)| head) {
        "workspaceFolder" | "workspaceRoot" | "cwd" | "fileWorkspaceFolder" => lossy(root),
        "workspaceFolderBasename" => root
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default(),
        "/" | "pathSeparator" => std::path::MAIN_SEPARATOR.to_string(),
        "userHome" => {
            std::env::var(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).unwrap_or_default()
        }
        "env" => std::env::var(&name[4..]).unwrap_or_default(),
        "file" => file_part(|file, _| Some(file.to_string_lossy().to_string()))?,
        "fileBasename" => {
            file_part(|file, _| Some(file.file_name()?.to_string_lossy().to_string()))?
        }
        "fileBasenameNoExtension" => {
            file_part(|file, _| Some(file.file_stem()?.to_string_lossy().to_string()))?
        }
        "fileExtname" => file_part(|file, _| {
            Some(
                file.extension()
                    .map(|e| format!(".{}", e.to_string_lossy()))
                    .unwrap_or_default(),
            )
        })?,
        "fileDirname" => file_part(|file, _| Some(file.parent()?.to_string_lossy().to_string()))?,
        "relativeFile" => file_part(|file, root| {
            Some(file.strip_prefix(root).ok()?.to_string_lossy().to_string())
        })?,
        "relativeFileDirname" => file_part(|file, root| {
            Some(
                file.parent()?
                    .strip_prefix(root)
                    .ok()?
                    .to_string_lossy()
                    .to_string(),
            )
        })?,
        "input" | "command" | "config" | "selectedText" | "lineNumber" | "execPath" => {
            return Err(format!("Asks VS Code for ${{{name}}}."))
        }
        _ => return Err(format!("Uses ${{{name}}}, which Pragma does not know.")),
    })
}

#[cfg(test)]
mod tests;
