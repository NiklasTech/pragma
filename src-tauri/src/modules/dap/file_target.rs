//! The command that debugs the open file with the project's own runtime: the Python of its
//! virtual environment, a TypeScript runner from `node_modules`, or the binary `cargo build`
//! makes for a Rust file.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::modules::workspace_trust::require_trusted;
use crate::platform::{new_tokio_command, resolve_program};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DapFileRequest {
    pub workspace_root: String,
    pub file: String,
}

/// What `dap_start` needs to debug the file.
#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct DapFileTarget {
    pub adapter: String,
    pub command: String,
    pub cwd: String,
}

#[tauri::command]
pub async fn dap_file_config(
    app: tauri::AppHandle,
    req: DapFileRequest,
) -> Result<DapFileTarget, String> {
    require_trusted(&app, &req.workspace_root, "debug a file")?;
    let root = std::fs::canonicalize(&req.workspace_root).map_err(|e| e.to_string())?;
    let file =
        std::fs::canonicalize(&req.file).map_err(|e| format!("Cannot open the file: {e}"))?;
    if !file.starts_with(&root) {
        return Err("The file is outside the project.".into());
    }
    let dir = file
        .parent()
        .ok_or("The file has no folder.")?
        .to_path_buf();
    let extension = file
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or_default();
    match extension {
        "py" => {
            let python = python_interpreter(&root, &dir).await?;
            Ok(DapFileTarget {
                adapter: "python".into(),
                command: join(&[python, lossy(&file)]),
                cwd: lossy(&dir),
            })
        }
        "ts" | "mts" | "cts" | "tsx" => typescript_target(&root, &dir, &file).await,
        "rs" => rust_target(&root, &dir, &file).await,
        other => Err(format!(
            "Pragma cannot debug .{other} files with a project runtime."
        )),
    }
}

fn venv_python(venv: &Path) -> PathBuf {
    if cfg!(windows) {
        venv.join("Scripts").join("python.exe")
    } else {
        venv.join("bin").join("python")
    }
}

/// The Python of the project: a `.venv`, `venv` or `env` folder from the file's folder up to the
/// project root, Poetry's environment, else the Python on the PATH.
async fn python_interpreter(root: &Path, dir: &Path) -> Result<String, String> {
    let venv = ancestors_within(dir, root).find_map(|folder| {
        [".venv", "venv", "env"]
            .iter()
            .map(|name| venv_python(&folder.join(name)))
            .find(|python| python.is_file())
    });
    if let Some(python) = venv {
        return Ok(lossy(&python));
    }
    let project =
        ancestors_within(dir, root).find(|folder| folder.join("pyproject.toml").is_file());
    if let Some(project) = project {
        let pyproject = std::fs::read_to_string(project.join("pyproject.toml")).unwrap_or_default();
        if project.join("uv.lock").is_file() || pyproject.contains("[tool.uv") {
            return Err(format!(
                "This uv project has no environment yet. Run `uv sync` in {}.",
                lossy(project)
            ));
        }
        if pyproject.contains("[tool.poetry") {
            return poetry_python(project).await;
        }
    }
    ["python3", "python"]
        .iter()
        .find_map(|name| resolve_program(name).ok())
        .map(|path| lossy(&path))
        .ok_or_else(|| {
            "Python is not installed. Install it from https://www.python.org/downloads/.".into()
        })
}

async fn poetry_python(project: &Path) -> Result<String, String> {
    let poetry = resolve_program("poetry").map_err(|_| {
        "This is a Poetry project, but Poetry is not installed. Install it from https://python-poetry.org/docs/#installation.".to_string()
    })?;
    let output = new_tokio_command(poetry)
        .args(["env", "info", "--path"])
        .current_dir(project)
        .output()
        .await
        .map_err(|e| format!("Could not run poetry: {e}"))?;
    let venv = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let python = venv_python(Path::new(&venv));
    if !output.status.success() || venv.is_empty() || !python.is_file() {
        return Err(format!(
            "This Poetry project has no environment yet. Run `poetry install` in {}.",
            lossy(project)
        ));
    }
    Ok(lossy(&python))
}

/// The TypeScript runner the project has: tsx, else ts-node, else Node's own type stripping.
async fn typescript_target(root: &Path, dir: &Path, file: &Path) -> Result<DapFileTarget, String> {
    let installed = |package: &str| {
        ancestors_within(dir, root)
            .find(|folder| {
                folder
                    .join("node_modules")
                    .join(package)
                    .join("package.json")
                    .is_file()
            })
            .map(Path::to_path_buf)
    };
    let (flags, cwd): (&[&str], PathBuf) = if let Some(project) = installed("tsx") {
        (&["--import", "tsx"], project)
    } else if let Some(project) = installed("ts-node") {
        (&["--require", "ts-node/register"], project)
    } else if node_strips_types().await {
        (&["--experimental-strip-types"], dir.to_path_buf())
    } else {
        return Err(
            "Node cannot run TypeScript here. Run `npm install -D tsx` in the project, or install Node 22.6 or newer."
                .into(),
        );
    };
    let mut parts = vec!["node".to_string()];
    parts.extend(flags.iter().map(|flag| flag.to_string()));
    parts.push(lossy(file));
    Ok(DapFileTarget {
        adapter: "node".into(),
        command: join(&parts),
        cwd: lossy(&cwd),
    })
}

/// Node 22.6 and newer run TypeScript files by stripping their types.
async fn node_strips_types() -> bool {
    let Ok(node) = resolve_program("node") else {
        return false;
    };
    let Ok(output) = new_tokio_command(node).arg("--version").output().await else {
        return false;
    };
    parse_node_version(&String::from_utf8_lossy(&output.stdout)) >= Some((22, 6))
}

pub(crate) fn parse_node_version(text: &str) -> Option<(u32, u32)> {
    let mut parts = text.trim().trim_start_matches('v').split('.');
    Some((parts.next()?.parse().ok()?, parts.next()?.parse().ok()?))
}

async fn rust_target(root: &Path, dir: &Path, file: &Path) -> Result<DapFileTarget, String> {
    let krate = ancestors_within(dir, root)
        .find(|folder| folder.join("Cargo.toml").is_file())
        .ok_or("The file belongs to no Cargo package.")?
        .to_path_buf();
    let cargo = resolve_program("cargo")
        .map_err(|_| "Rust is not installed. Install it from https://rustup.rs.".to_string())?;
    let output = new_tokio_command(cargo)
        .args(["build", "--message-format=json-render-diagnostics"])
        .current_dir(&krate)
        .output()
        .await
        .map_err(|e| format!("Could not run cargo: {e}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let errors: Vec<&str> = stderr
            .lines()
            .filter(|line| !line.trim_start().starts_with("Compiling"))
            .take(12)
            .collect();
        return Err(format!("cargo build failed:\n{}", errors.join("\n")));
    }
    let binary = pick_binary(&String::from_utf8_lossy(&output.stdout), file)?;
    Ok(DapFileTarget {
        adapter: "lldb".into(),
        command: join(&[binary]),
        cwd: lossy(&krate),
    })
}

/// The binary cargo built from `file`, else the package's only binary.
pub(crate) fn pick_binary(messages: &str, file: &Path) -> Result<String, String> {
    let binaries: Vec<(PathBuf, String)> = messages
        .lines()
        .filter_map(|line| serde_json::from_str::<Value>(line).ok())
        .filter(|message| {
            message["reason"] == "compiler-artifact"
                && message["target"]["kind"]
                    .as_array()
                    .is_some_and(|kinds| kinds.iter().any(|kind| kind == "bin"))
        })
        .filter_map(|message| {
            Some((
                PathBuf::from(message["target"]["src_path"].as_str()?),
                message["executable"].as_str()?.to_string(),
            ))
        })
        .collect();
    if let Some((_, executable)) = binaries.iter().find(|(source, _)| source == file) {
        return Ok(executable.clone());
    }
    match binaries.as_slice() {
        [] => Err("The package has no binary to run. Debug one of its tests instead.".into()),
        [(_, executable)] => Ok(executable.clone()),
        _ => Err(format!(
            "The package has {} binaries. Open the main file of the one to debug.",
            binaries.len()
        )),
    }
}

fn ancestors_within<'a>(start: &'a Path, root: &'a Path) -> impl Iterator<Item = &'a Path> {
    start
        .ancestors()
        .take_while(move |dir| dir.starts_with(root))
}

fn lossy(path: &Path) -> String {
    path.to_string_lossy().to_string()
}

/// A command line the debugger splits again: parts with blanks are quoted.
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

#[cfg(test)]
mod tests {
    use super::*;

    fn write(path: &Path, text: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    #[tokio::test]
    async fn python_uses_the_nearest_virtual_environment() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let python = venv_python(&root.join(".venv"));
        write(&python, "");
        let src = root.join("pkg/src");
        std::fs::create_dir_all(&src).unwrap();

        assert_eq!(
            python_interpreter(root, &src).await.unwrap(),
            lossy(&python)
        );
    }

    #[tokio::test]
    async fn a_uv_project_without_environment_says_how_to_make_one() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        write(&root.join("pyproject.toml"), "[project]\nname = \"x\"\n");
        write(&root.join("uv.lock"), "");

        let error = python_interpreter(root, root).await.unwrap_err();
        assert!(error.contains("uv sync"), "{error}");
    }

    #[tokio::test]
    async fn typescript_runs_through_the_installed_runner() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        write(&root.join("node_modules/tsx/package.json"), "{}");
        let file = root.join("src/main.ts");
        write(&file, "");

        let target = typescript_target(root, &root.join("src"), &file)
            .await
            .unwrap();
        assert_eq!(
            target.command,
            format!("node --import tsx {}", lossy(&file))
        );
        assert_eq!(target.cwd, lossy(root));
    }

    #[test]
    fn reads_node_versions() {
        assert_eq!(parse_node_version("v22.6.0\n"), Some((22, 6)));
        assert!(parse_node_version("v20.11.1") < Some((22, 6)));
        assert!(parse_node_version("v23.0.0") >= Some((22, 6)));
        assert_eq!(parse_node_version(""), None);
    }

    #[test]
    fn picks_the_binary_of_the_file_or_the_only_one() {
        let artifact = |src: &str, exe: &str| {
            format!(
                r#"{{"reason":"compiler-artifact","target":{{"kind":["bin"],"src_path":"{src}"}},"executable":"{exe}"}}"#
            )
        };
        let lib = r#"{"reason":"compiler-artifact","target":{"kind":["lib"],"src_path":"/c/src/lib.rs"},"executable":null}"#;
        let two = [
            lib.to_string(),
            artifact("/c/src/main.rs", "/c/target/debug/app"),
            artifact("/c/src/bin/tool.rs", "/c/target/debug/tool"),
        ]
        .join("\n");

        assert_eq!(
            pick_binary(&two, Path::new("/c/src/bin/tool.rs")).unwrap(),
            "/c/target/debug/tool"
        );
        assert!(pick_binary(&two, Path::new("/c/src/util.rs")).is_err());

        let one = [
            lib.to_string(),
            artifact("/c/src/main.rs", "/c/target/debug/app"),
        ]
        .join("\n");
        assert_eq!(
            pick_binary(&one, Path::new("/c/src/util.rs")).unwrap(),
            "/c/target/debug/app"
        );
        assert!(pick_binary(lib, Path::new("/c/src/lib.rs")).is_err());
    }
}
