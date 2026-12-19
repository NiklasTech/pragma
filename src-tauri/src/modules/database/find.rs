use std::path::Path;

use ignore::{Walk, WalkBuilder};

use crate::modules::fs::validate_path;

const EXTENSIONS: [&str; 4] = ["db", "sqlite", "sqlite3", "db3"];
const SKIPPED_FOLDERS: [&str; 5] = [".git", "node_modules", "target", ".venv", "vendor"];
const MAX_DEPTH: usize = 8;
const MAX_FILES: usize = 50;

/// Everything in a project but its dependencies. Databases and `.env` files are usually ignored by
/// git, so ignore rules do not apply.
pub(super) fn project_walk(root: &Path, max_depth: usize) -> Walk {
    WalkBuilder::new(root)
        .standard_filters(false)
        .max_depth(Some(max_depth))
        .filter_entry(|entry| {
            !entry
                .file_name()
                .to_str()
                .is_some_and(|name| SKIPPED_FOLDERS.contains(&name))
        })
        .build()
}

/// SQLite files in a project.
pub fn sqlite_files(root: &str) -> Result<Vec<String>, String> {
    let root = validate_path(root)?;
    if !root.is_dir() {
        return Err(format!("There is no folder at {}", root.display()));
    }
    let mut files: Vec<String> = project_walk(root, MAX_DEPTH)
        .flatten()
        .filter(|entry| entry.file_type().is_some_and(|kind| kind.is_file()))
        .filter(|entry| has_extension(entry.path()))
        .filter(|entry| super::sqlite::check_file(entry.path()).is_ok())
        .take(MAX_FILES)
        .map(|entry| entry.path().to_string_lossy().into_owned())
        .collect();
    files.sort();
    Ok(files)
}

fn has_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| EXTENSIONS.contains(&extension.to_ascii_lowercase().as_str()))
}
