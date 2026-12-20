//! The commands that could start the servers behind a page. They all come from what the project
//! itself defines, so no framework and no command is assumed.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use super::cmdline::resolve_cwd;
use super::commands::run_detect_configs;
use super::types::{RunConfig, RunKind};

/// Folders beside the page's own, such as `backend` next to `frontend`.
const MAX_NEIGHBORS: usize = 40;
const SKIPPED: [&str; 6] = ["node_modules", "target", "dist", "build", "out", "vendor"];

/// Commands for a page in `folder`: those of its own folder and the ones above it first, then
/// the servers of the project's other top folders. Every command names the folder it runs in.
#[tauri::command(async)]
pub fn run_server_commands(
    workspace_root: String,
    folder: String,
) -> Result<Vec<RunConfig>, String> {
    let root = Path::new(&workspace_root);
    let above = folders_above(root, Path::new(&folder));
    let mut found = Vec::new();
    for dir in &above {
        found.extend(commands_of(root, dir));
    }
    for dir in neighbors(root).iter().filter(|dir| !above.contains(dir)) {
        let servers = commands_of(root, dir)
            .into_iter()
            .filter(|config| config.kind == Some(RunKind::Server));
        found.extend(servers);
    }

    let mut seen = HashSet::new();
    found.retain(|config| seen.insert((config.cwd.clone(), config.command.clone())));
    Ok(found)
}

/// The folder and its parents up to the project folder; only the project folder for one outside.
fn folders_above(root: &Path, folder: &Path) -> Vec<PathBuf> {
    if !folder.starts_with(root) {
        return vec![root.to_path_buf()];
    }
    folder
        .ancestors()
        .take_while(|dir| dir.starts_with(root))
        .map(Path::to_path_buf)
        .collect()
}

fn neighbors(root: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(root) else {
        return Vec::new();
    };
    let mut dirs: Vec<PathBuf> = entries
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .filter(|entry| {
            let name = entry.file_name();
            let name = name.to_string_lossy();
            !name.starts_with('.') && !SKIPPED.contains(&name.as_ref())
        })
        .map(|entry| entry.path())
        .collect();
    dirs.sort();
    dirs.truncate(MAX_NEIGHBORS);
    dirs
}

fn commands_of(root: &Path, dir: &Path) -> Vec<RunConfig> {
    let folder = dir.to_string_lossy();
    let place = dir
        .strip_prefix(root)
        .map(|path| path.to_string_lossy().replace('\\', "/"))
        .unwrap_or_default();
    run_detect_configs(folder.to_string())
        .unwrap_or_default()
        .into_iter()
        .map(|config| RunConfig {
            name: if place.is_empty() {
                config.name
            } else {
                format!("{place}: {}", config.name)
            },
            // One spelling per folder, also where `/` and `\` both separate.
            cwd: Some(
                Path::new(&resolve_cwd(config.cwd.as_deref(), &folder))
                    .components()
                    .collect::<PathBuf>()
                    .to_string_lossy()
                    .into_owned(),
            ),
            ..config
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(path: PathBuf, text: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    fn commands(root: &Path, folder: &str) -> Vec<(String, String)> {
        run_server_commands(
            root.to_string_lossy().into_owned(),
            root.join(folder).to_string_lossy().into_owned(),
        )
        .unwrap()
        .into_iter()
        .map(|config| (config.name, config.command))
        .collect()
    }

    fn pair(name: &str, command: &str) -> (String, String) {
        (name.to_string(), command.to_string())
    }

    #[test]
    fn finds_the_page_folder_first_and_servers_of_other_frameworks_beside_it() {
        let dir = tempfile::tempdir().unwrap();
        write(
            dir.path().join("frontend/package.json"),
            r#"{"scripts":{"dev":"anything","lint":"x"}}"#,
        );
        write(dir.path().join("backend/requirements.txt"), "");
        write(dir.path().join("backend/manage.py"), "");
        write(
            dir.path().join("tools/package.json"),
            r#"{"scripts":{"lint":"x"}}"#,
        );
        write(dir.path().join("Makefile"), "serve:\n\techo hi\n");

        assert_eq!(
            commands(dir.path(), "frontend"),
            vec![
                pair("frontend: dev", "npm run dev"),
                pair("frontend: lint", "npm run lint"),
                pair("make serve", "make serve"),
                pair("backend: django", "python manage.py runserver"),
            ]
        );
    }

    #[test]
    fn names_the_folder_each_command_runs_in_and_lists_none_twice() {
        let dir = tempfile::tempdir().unwrap();
        write(
            dir.path().join("package.json"),
            r#"{"workspaces":["apps/*"],"scripts":{"start":"x"}}"#,
        );
        write(
            dir.path().join("apps/web/package.json"),
            r#"{"name":"web","scripts":{"dev":"x"}}"#,
        );
        let found = run_server_commands(
            dir.path().to_string_lossy().into_owned(),
            dir.path().join("apps/web").to_string_lossy().into_owned(),
        )
        .unwrap();
        let folders: Vec<_> = found
            .iter()
            .map(|config| {
                let cwd = config.cwd.clone().unwrap();
                let place = Path::new(&cwd).strip_prefix(dir.path()).unwrap().to_owned();
                (
                    place.to_string_lossy().replace('\\', "/"),
                    config.command.clone(),
                )
            })
            .collect();
        assert_eq!(
            folders,
            vec![pair("apps/web", "npm run dev"), pair("", "npm run start")]
        );
    }

    #[test]
    fn looks_only_in_the_project_for_a_folder_outside_it() {
        let dir = tempfile::tempdir().unwrap();
        let other = tempfile::tempdir().unwrap();
        write(
            other.path().join("package.json"),
            r#"{"scripts":{"dev":"x"}}"#,
        );
        let found = run_server_commands(
            dir.path().to_string_lossy().into_owned(),
            other.path().to_string_lossy().into_owned(),
        );
        assert!(found.unwrap().is_empty());
    }
}
