use std::io::{BufRead, BufReader};
use std::path::Path;

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager, Runtime};

use super::claude_resume::{account_dir, find_transcript, valid_session_id};

const MAX_TEXT_CHARS: usize = 4000;
const MAX_REQUESTS: usize = 5;

/// What a Claude Code session was asked to do and where it stopped, for another CLI to take over.
#[derive(Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionSummary {
    /// The first thing the user asked for.
    pub goal: Option<String>,
    /// The newest requests after the first, oldest first.
    pub requests: Vec<String>,
    /// The agent's last text before it stopped.
    pub last_words: Option<String>,
}

fn clip(text: &str) -> String {
    let text = text.trim();
    match text.char_indices().nth(MAX_TEXT_CHARS) {
        Some((end, _)) => format!("{}…", &text[..end]),
        None => text.to_string(),
    }
}

/// The text blocks of a message; none for tool results, which are not something anyone typed.
fn message_text(content: &Value) -> Option<String> {
    if let Some(text) = content.as_str() {
        return Some(text.to_string());
    }
    let blocks = content.as_array()?;
    if blocks.iter().any(|block| block["type"] == "tool_result") {
        return None;
    }
    let texts: Vec<&str> = blocks
        .iter()
        .filter(|block| block["type"] == "text")
        .filter_map(|block| block["text"].as_str())
        .collect();
    Some(texts.join("\n\n"))
}

/// A prompt the user wrote, not a slash command, a hook note or an interruption marker.
fn typed_prompt(entry: &Value) -> Option<String> {
    let text = message_text(&entry["message"]["content"])?;
    let text = text.trim();
    if text.is_empty() || text.starts_with('<') || text.starts_with("[Request interrupted") {
        return None;
    }
    Some(clip(text))
}

pub fn summarize_transcript(transcript: &Path) -> std::io::Result<SessionSummary> {
    let mut summary = SessionSummary::default();
    let mut requests = Vec::new();
    for line in BufReader::new(std::fs::File::open(transcript)?).split(b'\n') {
        let Ok(entry) = serde_json::from_slice::<Value>(&line?) else {
            continue;
        };
        if entry["isSidechain"] == true || entry["isMeta"] == true {
            continue;
        }
        match entry["type"].as_str() {
            Some("user") => {
                let Some(prompt) = typed_prompt(&entry) else {
                    continue;
                };
                if summary.goal.is_none() {
                    summary.goal = Some(prompt);
                } else {
                    requests.push(prompt);
                }
            }
            Some("assistant") => {
                if let Some(text) = message_text(&entry["message"]["content"])
                    .filter(|text| !text.trim().is_empty())
                {
                    summary.last_words = Some(clip(&text));
                }
            }
            _ => {}
        }
    }
    let skip = requests.len().saturating_sub(MAX_REQUESTS);
    summary.requests = requests.into_iter().skip(skip).collect();
    Ok(summary)
}

/// Reads a session's transcript for the brief that hands its work to another CLI.
#[tauri::command]
pub async fn claude_session_summary<R: Runtime>(
    app: AppHandle<R>,
    session_id: String,
    config_dir: Option<String>,
) -> Result<SessionSummary, String> {
    if !valid_session_id(&session_id) {
        return Err("Invalid session id".to_string());
    }
    let home = app
        .path()
        .home_dir()
        .map_err(|error| format!("Could not resolve the home folder: {error}"))?;
    let env_dir = std::env::var("CLAUDE_CONFIG_DIR").ok();
    tauri::async_runtime::spawn_blocking(move || {
        let dir = account_dir(config_dir.as_deref(), env_dir.as_deref(), &home)?;
        let transcript = find_transcript(&dir, &session_id)
            .ok_or_else(|| "The session's transcript was not found".to_string())?;
        summarize_transcript(&transcript)
            .map_err(|error| format!("Could not read the session: {error}"))
    })
    .await
    .map_err(|error| format!("Could not read the session: {error}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn transcript(lines: &[Value]) -> (tempfile::TempDir, std::path::PathBuf) {
        let dir = tempfile::tempdir().expect("temp dir");
        let path = dir.path().join("s.jsonl");
        let text: Vec<String> = lines.iter().map(Value::to_string).collect();
        std::fs::write(&path, text.join("\n")).expect("write transcript");
        (dir, path)
    }

    fn user(content: Value) -> Value {
        serde_json::json!({ "type": "user", "message": { "role": "user", "content": content } })
    }

    fn assistant(blocks: Value) -> Value {
        serde_json::json!({ "type": "assistant", "message": { "role": "assistant", "content": blocks } })
    }

    #[test]
    fn keeps_typed_prompts_and_the_last_text() {
        let (_dir, path) = transcript(&[
            serde_json::json!({ "type": "ai-title", "aiTitle": "Billing" }),
            user(serde_json::json!("<command-name>/clear</command-name>")),
            serde_json::json!({ "type": "user", "isMeta": true, "message": { "content": "Base directory for this skill" } }),
            user(serde_json::json!("Add a CSV export to billing")),
            assistant(serde_json::json!([
                { "type": "text", "text": "Looking at the billing page." },
                { "type": "tool_use", "id": "t1", "name": "Read", "input": {} }
            ])),
            user(
                serde_json::json!([{ "type": "tool_result", "tool_use_id": "t1", "content": "file" }]),
            ),
            user(serde_json::json!([{ "type": "text", "text": "Also add a PDF export" }])),
            user(serde_json::json!("[Request interrupted by user]")),
            assistant(serde_json::json!([{ "type": "text", "text": "CSV works, PDF is next." }])),
            assistant(
                serde_json::json!([{ "type": "tool_use", "id": "t2", "name": "Bash", "input": {} }]),
            ),
            serde_json::json!({ "type": "assistant", "isSidechain": true, "message": { "content": [{ "type": "text", "text": "subagent" }] } }),
        ]);
        let summary = summarize_transcript(&path).expect("summary");
        assert_eq!(
            summary,
            SessionSummary {
                goal: Some("Add a CSV export to billing".to_string()),
                requests: vec!["Also add a PDF export".to_string()],
                last_words: Some("CSV works, PDF is next.".to_string()),
            }
        );
    }

    #[test]
    fn keeps_only_the_newest_requests_and_clips_long_text() {
        let mut lines = vec![user(serde_json::json!("goal"))];
        lines.extend((1..=7).map(|n| user(serde_json::json!(format!("request {n}")))));
        lines.push(assistant(serde_json::json!([
            { "type": "text", "text": "x".repeat(MAX_TEXT_CHARS + 10) }
        ])));
        let (_dir, path) = transcript(&lines);
        let summary = summarize_transcript(&path).expect("summary");
        assert_eq!(
            summary.requests.first().map(String::as_str),
            Some("request 3")
        );
        assert_eq!(summary.requests.len(), MAX_REQUESTS);
        let last = summary.last_words.expect("last words");
        assert_eq!(last.chars().count(), MAX_TEXT_CHARS + 1);
        assert!(last.ends_with('…'));
    }

    #[test]
    fn a_session_without_prompts_has_an_empty_summary() {
        let (_dir, path) = transcript(&[serde_json::json!({ "type": "summary" })]);
        assert_eq!(
            summarize_transcript(&path).expect("summary"),
            SessionSummary::default()
        );
    }
}
