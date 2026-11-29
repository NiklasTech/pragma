use tauri::State;

use crate::ai::acp::reported_terminals::ChatTerminal;
use crate::ai::acp::terminals::is_terminal_id;
use crate::ai::acp::AcpSessionManager;

fn checked_id(terminal_id: &str) -> Result<(), String> {
    if is_terminal_id(terminal_id) {
        Ok(())
    } else {
        Err("invalid terminal id".to_string())
    }
}

/// The most output of a command a chat shows at once.
const MAX_TAIL_BYTES: usize = 256 * 1024;

/// The last output of a command a coding CLI ran; `None` once Pragma forgot it.
#[tauri::command]
pub fn cli_acp_terminal_output(
    terminal_id: String,
    tail_bytes: usize,
    state: State<'_, AcpSessionManager>,
) -> Result<Option<ChatTerminal>, String> {
    checked_id(&terminal_id)?;
    Ok(state.terminal_snapshot(&terminal_id, tail_bytes.min(MAX_TAIL_BYTES)))
}

/// Stops a command a coding CLI ran; the CLI sees it end.
#[tauri::command]
pub async fn cli_acp_stop_terminal(
    terminal_id: String,
    state: State<'_, AcpSessionManager>,
) -> Result<(), String> {
    checked_id(&terminal_id)?;
    state
        .stop_terminal(&terminal_id)
        .await
        .map_err(|e| e.to_string())
}
