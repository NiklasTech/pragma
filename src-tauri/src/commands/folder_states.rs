//! What the repository bar shows about its folders: whether they are still there, and which
//! repository a worktree belongs to. Reads git's own files, so it stays cheap for many folders.

use std::fs;
use std::path::{Component, Path, PathBuf};

use serde::Serialize;

/// More folders than anyone keeps open; the rest is left out.
const MAX_FOLDERS: usize = 200;

#[derive(Debug, PartialEq, Serialize)]
pub struct WorktreeOf {
    /// Main folder of the repository the worktree belongs to.
    repository: String,
    branch: Option<String>,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct FolderState {
    path: String,
    missing: bool,
    worktree: Option<WorktreeOf>,
}

#[tauri::command(async)]
pub fn folder_states(paths: Vec<String>) -> Result<Vec<FolderState>, String> {
    Ok(paths.into_iter().take(MAX_FOLDERS).map(state_of).collect())
}

fn state_of(path: String) -> FolderState {
    let folder = Path::new(&path);
    let missing = !folder.is_dir();
    let worktree = if missing { None } else { worktree_of(folder) };
    FolderState {
        path,
        missing,
        worktree,
    }
}

/// Joins and resolves `.` and `..` without touching the disk, as git writes relative paths too.
fn resolve(base: &Path, path: &str) -> PathBuf {
    let mut resolved = PathBuf::new();
    for component in base.join(path).components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                resolved.pop();
            }
            other => resolved.push(other),
        }
    }
    resolved
}

/// A linked worktree has a `.git` file that points into the `worktrees` folder of its repository.
fn worktree_of(folder: &Path) -> Option<WorktreeOf> {
    let link = fs::read_to_string(folder.join(".git")).ok()?;
    let git_dir = resolve(folder, link.trim().strip_prefix("gitdir:")?.trim());
    let common = fs::read_to_string(git_dir.join("commondir")).ok()?;
    let common_dir = resolve(&git_dir, common.trim());
    let repository = if common_dir.file_name()? == ".git" {
        common_dir.parent()?.to_path_buf()
    } else {
        common_dir
    };
    let head = fs::read_to_string(git_dir.join("HEAD")).ok()?;
    Some(WorktreeOf {
        repository: repository.to_string_lossy().into_owned(),
        branch: head
            .trim()
            .strip_prefix("ref: refs/heads/")
            .map(str::to_string),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(path: &Path, text: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    fn state(path: &Path) -> FolderState {
        state_of(path.to_string_lossy().into_owned())
    }

    #[test]
    fn marks_a_folder_that_is_gone() {
        let dir = tempfile::tempdir().unwrap();
        assert!(state(&dir.path().join("gone")).missing);
        let there = state(dir.path());
        assert!(!there.missing);
        assert_eq!(there.worktree, None);
    }

    #[test]
    fn names_the_repository_and_branch_of_a_worktree() {
        let dir = tempfile::tempdir().unwrap();
        let git_dir = dir.path().join("shop/.git/worktrees/wt");
        write(&git_dir.join("commondir"), "../..\n");
        write(&git_dir.join("HEAD"), "ref: refs/heads/feature/prices\n");
        let worktree = dir.path().join("wt");
        write(
            &worktree.join(".git"),
            &format!("gitdir: {}\n", git_dir.display()),
        );

        let found = state(&worktree).worktree.unwrap();
        assert_eq!(Path::new(&found.repository), dir.path().join("shop"));
        assert_eq!(found.branch.as_deref(), Some("feature/prices"));

        write(
            &git_dir.join("HEAD"),
            "1f0c5ca0000000000000000000000000000000aa\n",
        );
        assert_eq!(state(&worktree).worktree.unwrap().branch, None);
    }

    #[test]
    fn follows_a_relative_link_and_leaves_submodules_alone() {
        let dir = tempfile::tempdir().unwrap();
        let git_dir = dir.path().join("shop/.git/worktrees/wt");
        write(&git_dir.join("commondir"), "../..");
        write(&git_dir.join("HEAD"), "ref: refs/heads/main");
        let worktree = dir.path().join("wt");
        write(
            &worktree.join(".git"),
            "gitdir: ../shop/.git/worktrees/wt\n",
        );
        let found = state(&worktree).worktree.unwrap();
        assert_eq!(Path::new(&found.repository), dir.path().join("shop"));

        let module = dir.path().join("shop/lib");
        write(
            &dir.path().join("shop/.git/modules/lib/HEAD"),
            "ref: refs/heads/main",
        );
        write(&module.join(".git"), "gitdir: ../.git/modules/lib\n");
        assert_eq!(state(&module).worktree, None);
    }
}
