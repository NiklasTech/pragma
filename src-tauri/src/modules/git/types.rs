use serde::{Deserialize, Serialize};

pub(crate) const DEFAULT_TIMEOUT_SECS: u64 = 30;
pub(crate) const NETWORK_TIMEOUT_SECS: u64 = 120;
pub(crate) const MAX_TIMEOUT_SECS: u64 = 180;
pub(crate) const MAX_OUTPUT_BYTES: usize = 2 * 1024 * 1024;
pub(crate) const MAX_FILE_BYTES: u64 = 2 * 1024 * 1024;
pub(crate) const MIN_GIT_VERSION: &str = "2.23";

#[derive(Serialize)]
pub struct GitRepoInfo {
    pub repo_root: String,
    pub branch: String,
    pub upstream: Option<String>,
    pub is_detached: bool,
}

#[derive(Serialize)]
pub struct GitStatusEntry {
    pub path: String,
    pub original_path: Option<String>,
    pub status: String,
    pub status_code: String,
    pub is_staged: bool,
    pub is_unstaged: bool,
    pub is_conflicted: bool,
}

#[derive(Serialize)]
pub struct GitStatusSnapshot {
    pub repo: GitRepoInfo,
    pub changed_files: Vec<GitStatusEntry>,
    pub ahead: u32,
    pub behind: u32,
    /// Untracked files left out of `changed_files` once there are too many to list.
    pub untracked_omitted: usize,
}

#[derive(Serialize)]
pub struct GitBranch {
    pub name: String,
    pub is_head: bool,
    /// Set when the branch is checked out in another worktree, where git refuses to check it out again.
    pub worktree_path: Option<String>,
}

#[derive(Serialize)]
pub struct GitCommit {
    pub id: String,
    pub message: String,
    pub author: String,
    pub time: i64,
}

#[derive(Serialize)]
pub struct GitLogEntry {
    pub sha: String,
    pub short_sha: String,
    pub author: String,
    pub author_email: String,
    pub timestamp_secs: i64,
    pub parents: Vec<String>,
    pub subject: String,
    pub tags: Vec<String>,
    pub files_changed: u32,
    pub insertions: u32,
    pub deletions: u32,
}

#[derive(Serialize)]
pub struct GitCommitDetails {
    pub sha: String,
    pub short_sha: String,
    pub subject: String,
    pub body: String,
    pub author: String,
    pub author_email: String,
    pub timestamp_secs: i64,
    pub parents: Vec<String>,
    pub files: Vec<GitCommitFileChange>,
}

#[derive(Serialize)]
pub struct GitCommitFileChange {
    pub path: String,
    pub original_path: Option<String>,
    pub status: String,
    pub status_label: String,
    pub added: u32,
    pub removed: u32,
    pub is_binary: bool,
}

#[derive(Serialize)]
pub struct GitDiffResult {
    pub diff_text: String,
    pub truncated: bool,
}

#[derive(Serialize)]
pub struct GitDiffContentResult {
    pub original_content: String,
    pub modified_content: String,
    pub is_binary: bool,
    pub fallback_patch: String,
    pub truncated: bool,
}

#[derive(Serialize)]
pub struct GitCommitResult {
    pub commit_sha: String,
    pub summary: String,
}

#[derive(Serialize)]
pub struct GitPushResult {
    pub pushed: bool,
}

#[derive(Serialize)]
pub struct GitPullResult {
    pub pulled: bool,
    pub had_conflicts: bool,
}

#[derive(Serialize, Debug)]
pub struct GitMergeResult {
    pub completed: bool,
    pub conflicts: Vec<String>,
}

#[derive(Serialize)]
pub struct GitRemote {
    pub name: String,
    pub url: String,
}

#[derive(Serialize)]
pub struct GitRemoteBranch {
    pub name: String,
    pub remote: String,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct StashEntry {
    pub index: u32,
    pub message: String,
    pub ref_name: String,
    pub timestamp_secs: i64,
}

#[derive(Serialize)]
pub struct GitConflictSides {
    pub base_content: String,
    pub current_content: String,
    pub incoming_content: String,
    pub worktree_content: String,
    pub is_binary: bool,
    pub truncated: bool,
}

#[derive(Serialize, Debug, Clone)]
pub struct GitBlameLine {
    pub line: u32,
    pub sha: String,
    pub short_sha: String,
    pub author: String,
    pub author_email: String,
    pub timestamp_secs: i64,
    pub content: String,
}

#[derive(Serialize, Debug, Clone)]
pub struct SmartCheckoutResult {
    pub stashed: bool,
    pub stash_ref: Option<String>,
    pub checkout_ok: bool,
    pub pop_ok: bool,
    pub pop_conflict: bool,
}

pub(crate) struct GitOutput {
    pub(crate) stdout: Vec<u8>,
    pub(crate) stderr: Vec<u8>,
    pub(crate) exit_code: Option<i32>,
    pub(crate) timed_out: bool,
    pub(crate) truncated: bool,
}

pub(crate) enum TextSource {
    Missing,
    Binary,
    Text(String),
}

impl TextSource {
    pub(crate) fn into_text(self) -> String {
        match self {
            TextSource::Text(text) => text,
            TextSource::Missing | TextSource::Binary => String::new(),
        }
    }
}
