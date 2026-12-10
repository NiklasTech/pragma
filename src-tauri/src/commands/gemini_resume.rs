//! Gemini CLI keeps each conversation in `<home>/.gemini/tmp/<project>/chats/` as
//! `session-<time>-<first 8 characters of the id>.jsonl`; the file's first line names the full id.

use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager, Runtime};

use super::claude_resume::valid_session_id;

const ID_PREFIX_LEN: usize = 8;

/// The folder Gemini CLI keeps its data in: `$GEMINI_CLI_HOME/.gemini`, else `~/.gemini`.
fn gemini_dir(env_home: Option<&str>, home: &Path) -> PathBuf {
    match env_home.filter(|dir| !dir.is_empty()) {
        Some(dir) => PathBuf::from(dir).join(".gemini"),
        None => home.join(".gemini"),
    }
}

fn names_session(file: &Path, session_id: &str) -> bool {
    let Ok(handle) = std::fs::File::open(file) else {
        return false;
    };
    let mut first = String::new();
    if BufReader::new(handle).read_line(&mut first).is_err() {
        return false;
    }
    serde_json::from_str::<serde_json::Value>(&first)
        .is_ok_and(|header| header["sessionId"].as_str() == Some(session_id))
}

/// Whether any project's chats hold the conversation. One without a message has no file yet.
pub(crate) fn session_exists(gemini_dir: &Path, session_id: &str) -> bool {
    let suffix = format!("-{}.jsonl", &session_id[..ID_PREFIX_LEN]);
    let Ok(projects) = std::fs::read_dir(gemini_dir.join("tmp")) else {
        return false;
    };
    projects.flatten().any(|project| {
        let Ok(chats) = std::fs::read_dir(project.path().join("chats")) else {
            return false;
        };
        chats.flatten().any(|chat| {
            let name = chat.file_name().to_string_lossy().into_owned();
            name.starts_with("session-")
                && name.ends_with(&suffix)
                && names_session(&chat.path(), session_id)
        })
    })
}

/// Whether Gemini CLI still holds the conversation, so `--resume` can pick it up; resuming an
/// unknown id ends Gemini CLI, and starting a new one under a taken id fails.
#[tauri::command]
pub async fn gemini_session_exists<R: Runtime>(
    app: AppHandle<R>,
    session_id: String,
) -> Result<bool, String> {
    if !valid_session_id(&session_id) {
        return Err("Invalid session id".to_string());
    }
    let home = app
        .path()
        .home_dir()
        .map_err(|error| format!("Could not resolve the home folder: {error}"))?;
    let env_home = std::env::var("GEMINI_CLI_HOME").ok();
    tauri::async_runtime::spawn_blocking(move || {
        session_exists(&gemini_dir(env_home.as_deref(), &home), &session_id)
    })
    .await
    .map_err(|error| format!("Could not look for the session: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "11111111-2222-4333-8444-555555555555";

    fn write_chat(dir: &Path, project: &str, name: &str, header: &str) {
        let chats = dir.join("tmp").join(project).join("chats");
        std::fs::create_dir_all(&chats).unwrap();
        std::fs::write(
            chats.join(name),
            format!("{header}\n{{\"type\":\"user\"}}\n"),
        )
        .unwrap();
    }

    #[test]
    fn finds_a_conversation_by_the_id_in_its_first_line() {
        let dir = tempfile::tempdir().unwrap();
        write_chat(
            dir.path(),
            "proj",
            "session-2026-12-10T22-10-11111111.jsonl",
            &format!("{{\"sessionId\":\"{ID}\",\"kind\":\"main\"}}"),
        );
        assert!(session_exists(dir.path(), ID));
    }

    #[test]
    fn a_file_with_the_same_prefix_but_another_id_does_not_count() {
        let dir = tempfile::tempdir().unwrap();
        write_chat(
            dir.path(),
            "proj",
            "session-2026-12-10T22-10-11111111.jsonl",
            "{\"sessionId\":\"11111111-9999-4333-8444-555555555555\"}",
        );
        assert!(!session_exists(dir.path(), ID));
        assert!(!session_exists(&dir.path().join("missing"), ID));
    }

    #[test]
    fn the_data_folder_follows_gemini_cli_home() {
        let home = Path::new("/Users/me");
        assert_eq!(gemini_dir(None, home), home.join(".gemini"));
        assert_eq!(gemini_dir(Some(""), home), home.join(".gemini"));
        assert_eq!(
            gemini_dir(Some("/acc"), home),
            Path::new("/acc").join(".gemini")
        );
    }
}
