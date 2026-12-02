use super::validate_workspace_root;
use ignore::WalkState;
use serde::Serialize;
use std::path::Path;
use std::sync::Mutex;

pub(super) const MAX_FILES: usize = 100_000;
const SKIPPED_DIRS: &[&str] = &[".git", "node_modules", "target"];
/// Folders this deep or shallower are also checked for `.env` files that `.gitignore` hides.
const ENV_FILE_DEPTH: usize = 3;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFiles {
    /// Paths relative to the workspace root, with `/` as separator.
    pub files: Vec<String>,
    pub truncated: bool,
}

/// Lists the files of a workspace for quick open, honoring `.gitignore`; dotfiles and ignored `.env` files are listed.
#[tauri::command(async)]
pub fn list_workspace_files(workspace_root: String) -> Result<WorkspaceFiles, String> {
    let root = validate_workspace_root(&workspace_root)?;
    Ok(collect_files(&root, MAX_FILES))
}

pub(super) fn collect_files(root: &Path, limit: usize) -> WorkspaceFiles {
    let mut builder = ignore::WalkBuilder::new(root);
    builder
        .hidden(false)
        .git_ignore(true)
        .git_global(true)
        .git_exclude(true)
        .ignore(true)
        .require_git(false)
        .filter_entry(|entry| {
            let is_dir = entry.file_type().is_some_and(|ft| ft.is_dir());
            !(is_dir && SKIPPED_DIRS.iter().any(|name| entry.file_name() == *name))
        });

    let listing = Mutex::new(WorkspaceFiles {
        files: Vec::new(),
        truncated: false,
    });
    // Several threads walk the tree, as ripgrep does; large repositories list about three times faster.
    builder.build_parallel().run(|| {
        Box::new(|entry| {
            // Unreadable entries are skipped so one folder without permission does not hide the rest.
            let Ok(entry) = entry else {
                return WalkState::Continue;
            };
            let found = if entry.file_type().is_some_and(|ft| ft.is_file()) {
                vec![entry.path().to_path_buf()]
            } else if entry.depth() < ENV_FILE_DEPTH {
                ignored_env_files(entry.path())
            } else {
                Vec::new()
            };
            let Ok(mut listing) = listing.lock() else {
                return WalkState::Quit;
            };
            for path in found {
                let Ok(relative) = path.strip_prefix(root) else {
                    continue;
                };
                if listing.files.len() >= limit {
                    listing.truncated = true;
                    return WalkState::Quit;
                }
                listing
                    .files
                    .push(relative.to_string_lossy().replace('\\', "/"));
            }
            WalkState::Continue
        })
    });

    let mut listing = listing
        .into_inner()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    listing.files.sort_unstable();
    listing.files.dedup();
    listing
}

/// `.env` files are usually ignored by git, yet they are what people open by name.
fn ignored_env_files(dir: &Path) -> Vec<std::path::PathBuf> {
    let Ok(read) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    read.flatten()
        .filter(|item| item.file_name().to_string_lossy().starts_with(".env"))
        .filter(|item| item.file_type().is_ok_and(|ft| ft.is_file()))
        .map(|item| item.path())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::collect_files;
    use std::fs;

    #[test]
    fn lists_files_relative_to_the_root_and_honors_gitignore() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir_all(root.join("src/nested")).unwrap();
        fs::write(root.join("src/nested/lib.rs"), "").unwrap();
        fs::write(root.join("README.md"), "").unwrap();
        fs::write(root.join(".gitignore"), "dist/\n*.log\n").unwrap();
        fs::create_dir(root.join("dist")).unwrap();
        fs::write(root.join("dist/bundle.js"), "").unwrap();
        fs::write(root.join("debug.log"), "").unwrap();
        for skipped in ["node_modules", "target", ".git"] {
            fs::create_dir(root.join(skipped)).unwrap();
            fs::write(root.join(skipped).join("file"), "").unwrap();
        }

        let mut result = collect_files(root, 100);
        result.files.sort();

        assert_eq!(
            result.files,
            vec![".gitignore", "README.md", "src/nested/lib.rs"]
        );
        assert!(!result.truncated);
    }

    #[test]
    fn lists_dotfiles_and_env_files_that_git_ignores() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir_all(root.join("apps/web")).unwrap();
        fs::create_dir_all(root.join(".github/workflows")).unwrap();
        fs::write(root.join(".gitignore"), ".env\n.env.local\n").unwrap();
        fs::write(root.join(".env"), "").unwrap();
        fs::write(root.join(".env.example"), "").unwrap();
        fs::write(root.join("apps/web/.env.local"), "").unwrap();
        fs::write(root.join(".github/workflows/ci.yml"), "").unwrap();

        let result = collect_files(root, 100);

        assert_eq!(
            result.files,
            vec![
                ".env",
                ".env.example",
                ".github/workflows/ci.yml",
                ".gitignore",
                "apps/web/.env.local",
            ]
        );
    }

    #[test]
    fn stops_at_the_limit() {
        let dir = tempfile::tempdir().unwrap();
        for index in 0..5 {
            fs::write(dir.path().join(format!("{index}.txt")), "").unwrap();
        }

        let result = collect_files(dir.path(), 3);

        assert_eq!(result.files.len(), 3);
        assert!(result.truncated);
    }
}
