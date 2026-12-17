use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::modules::git::errors::Result;
use crate::modules::git::process::{
    ensure_git_available, ensure_success, git_stdout_lines, run_git,
};
use crate::modules::git::types::DEFAULT_TIMEOUT_SECS;
use crate::modules::git::utils::authorized_repo_root;

use super::branch::ensure_safe_branch_name;

/// What happened to the worktree that held a branch, so this checkout can take the branch.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "outcome", rename_all = "camelCase")]
pub enum BranchRelease {
    /// No other worktree holds the branch (any more): check it out here.
    Free,
    /// The other worktree was clean; its HEAD is now detached at the same commit.
    Detached {
        #[serde(rename = "worktreePath")]
        worktree_path: String,
    },
    /// The other worktree has uncommitted work; it keeps the branch.
    Dirty {
        #[serde(rename = "worktreePath")]
        worktree_path: String,
    },
}

struct WorktreeEntry {
    path: PathBuf,
    branch: Option<String>,
    prunable: bool,
}

fn parse_worktrees(lines: &[String]) -> Vec<WorktreeEntry> {
    let mut entries = Vec::new();
    for line in lines {
        if let Some(path) = line.strip_prefix("worktree ") {
            entries.push(WorktreeEntry {
                path: PathBuf::from(path),
                branch: None,
                prunable: false,
            });
        } else if let Some(entry) = entries.last_mut() {
            if let Some(branch) = line.strip_prefix("branch refs/heads/") {
                entry.branch = Some(branch.to_string());
            } else if line == "prunable" || line.starts_with("prunable ") {
                entry.prunable = true;
            }
        }
    }
    entries
}

fn same_path(a: &Path, b: &Path) -> bool {
    let canonical =
        |path: &Path| std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    canonical(a) == canonical(b)
}

/// Frees `branch_name` when another worktree of this repository holds it: a stale worktree is
/// pruned, a clean one is detached at its commit, and one with uncommitted work is left alone.
pub fn release_branch(repo_root: &str, branch_name: &str) -> Result<BranchRelease> {
    ensure_safe_branch_name(branch_name)?;
    let repo_root = authorized_repo_root(repo_root)?;
    ensure_git_available()?;
    let root = repo_root.to_string_lossy().to_string();

    let lines = git_stdout_lines(&root, ["worktree", "list", "--porcelain"])?;
    let Some(holder) = parse_worktrees(&lines)
        .into_iter()
        .find(|entry| entry.branch.as_deref() == Some(branch_name))
    else {
        return Ok(BranchRelease::Free);
    };
    if same_path(&holder.path, &repo_root) {
        return Ok(BranchRelease::Free);
    }

    let worktree_path = holder.path.to_string_lossy().to_string();
    if holder.prunable || !holder.path.is_dir() {
        let output = run_git(Some(&root), ["worktree", "prune"], DEFAULT_TIMEOUT_SECS)?;
        ensure_success(&output, "git worktree prune failed")?;
        return Ok(BranchRelease::Free);
    }

    let status = git_stdout_lines(&worktree_path, ["status", "--porcelain"])?;
    if status.iter().any(|line| !line.trim().is_empty()) {
        return Ok(BranchRelease::Dirty { worktree_path });
    }

    let output = run_git(
        Some(&worktree_path),
        ["checkout", "--detach", "--quiet"],
        DEFAULT_TIMEOUT_SECS,
    )?;
    ensure_success(&output, "git checkout --detach failed")?;
    Ok(BranchRelease::Detached { worktree_path })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::modules::git::operations::checkout_branch;
    use crate::modules::git::operations::test_support::TestRepo;

    fn add_worktree(repo: &TestRepo, name: &str, branch: &str) -> PathBuf {
        let path = repo.outside_path(name);
        repo.git(&["worktree", "add", "-b", branch, path.to_str().unwrap()]);
        path
    }

    fn head_of(path: &Path) -> String {
        let output = std::process::Command::new("git")
            .args(["branch", "--show-current"])
            .current_dir(path)
            .output()
            .unwrap();
        String::from_utf8_lossy(&output.stdout).trim().to_string()
    }

    #[test]
    fn a_branch_no_worktree_holds_is_free() {
        let repo = TestRepo::new();
        repo.git(&["branch", "feature"]);

        assert_eq!(
            release_branch(&repo.root, "feature").unwrap(),
            BranchRelease::Free
        );
    }

    #[test]
    fn a_clean_worktree_is_detached_and_the_branch_can_be_checked_out() {
        let repo = TestRepo::new();
        let worktree = add_worktree(&repo, "agent", "feature");

        let release = release_branch(&repo.root, "feature").unwrap();

        assert!(matches!(release, BranchRelease::Detached { .. }));
        assert_eq!(head_of(&worktree), "");
        checkout_branch(&repo.root, "feature").unwrap();
        assert_eq!(repo.git(&["branch", "--show-current"]), "feature");
    }

    #[test]
    fn a_worktree_with_uncommitted_work_keeps_the_branch() {
        let repo = TestRepo::new();
        let worktree = add_worktree(&repo, "agent", "feature");
        std::fs::write(worktree.join("new.txt"), "work\n").unwrap();

        let release = release_branch(&repo.root, "feature").unwrap();

        assert!(matches!(release, BranchRelease::Dirty { .. }));
        assert_eq!(head_of(&worktree), "feature");
    }

    #[test]
    fn a_deleted_worktree_is_pruned() {
        let repo = TestRepo::new();
        let worktree = add_worktree(&repo, "gone", "feature");
        std::fs::remove_dir_all(&worktree).unwrap();

        assert_eq!(
            release_branch(&repo.root, "feature").unwrap(),
            BranchRelease::Free
        );
        checkout_branch(&repo.root, "feature").unwrap();
        assert_eq!(repo.git(&["branch", "--show-current"]), "feature");
    }

    #[test]
    fn the_own_branch_is_free_and_option_like_names_are_refused() {
        let repo = TestRepo::new();
        assert_eq!(
            release_branch(&repo.root, "main").unwrap(),
            BranchRelease::Free
        );
        assert!(release_branch(&repo.root, "--force").is_err());
    }
}
