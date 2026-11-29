//! Terminals an agent runs itself and only reports in `_meta` (`terminal_info`,
//! `terminal_output_delta`, `terminal_output`, `terminal_exit`), as Codex and Claude do. The chat
//! shows their output like that of Pragma's own terminals; only the agent can stop them.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use serde_json::Value;
use tokio::sync::watch;

use super::terminals::{
    AcpTerminals, ExitStatus, Output, Terminal, TerminalEvent, TerminalSnapshot,
    DEFAULT_OUTPUT_LIMIT,
};
use super::types::{SessionUpdateDetail, ToolCallContent};

/// The output a finished tool call keeps in the chat when the agent sent it only to its terminal.
const RESULT_TAIL_BYTES: usize = 64 * 1024;

/// What the chat shows of a terminal: its output, and whether the user can stop it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatTerminal {
    #[serde(flatten)]
    pub snapshot: TerminalSnapshot,
    pub stoppable: bool,
}

fn meta_terminal_id(report: &Value) -> Option<&str> {
    report
        .get("terminal_id")
        .and_then(Value::as_str)
        .filter(|id| !id.is_empty())
}

fn exit_report(report: &Value) -> ExitStatus {
    ExitStatus {
        exit_code: report
            .get("exit_code")
            .and_then(Value::as_i64)
            .and_then(|code| u32::try_from(code).ok()),
        signal: report
            .get("signal")
            .and_then(Value::as_str)
            .map(str::to_string),
    }
}

impl AcpTerminals {
    /// The id the chat knows an agent's terminal by: the agent's own for a terminal Pragma runs,
    /// else a reported terminal. A new tool call with the id of a finished one starts a new one.
    pub fn chat_terminal_id(
        &self,
        chat_session_id: &str,
        acp_session_id: &str,
        agent_id: &str,
        new_call: bool,
    ) -> String {
        if let Some(own) = self.get(agent_id) {
            if own.owned && own.chat_session_id == chat_session_id {
                return agent_id.to_string();
            }
        }
        let key = (chat_session_id.to_string(), agent_id.to_string());
        let known = self
            .reported
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(&key)
            .cloned();
        if let Some(id) = known {
            let finished = !self.get(&id).is_some_and(|terminal| terminal.is_running());
            if !(new_call && finished) {
                return id;
            }
        }

        let id = format!("term-{}", uuid::Uuid::new_v4());
        let terminal = Arc::new(Terminal {
            chat_session_id: chat_session_id.to_string(),
            acp_session_id: acp_session_id.to_string(),
            order: self.next_order.fetch_add(1, Ordering::SeqCst),
            owned: false,
            group: None,
            output: Mutex::new(Output::new(DEFAULT_OUTPUT_LIMIT)),
            exit: watch::channel(None).0,
            released: AtomicBool::new(false),
        });
        self.insert(id.clone(), terminal);
        self.reported
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(key, id.clone());
        id
    }

    /// Applies the terminal reports in a tool call's `_meta`.
    fn apply_reports(&self, chat_session_id: &str, acp_session_id: &str, meta: &Value) {
        let terminal_of = |report: &Value| {
            let agent_id = meta_terminal_id(report)?;
            let id = self.chat_terminal_id(chat_session_id, acp_session_id, agent_id, false);
            Some((id.clone(), self.get(&id)?))
        };
        let mut changed: HashMap<String, Option<ExitStatus>> = HashMap::new();

        for (key, replace) in [("terminal_output", true), ("terminal_output_delta", false)] {
            let Some(report) = meta.get(key) else {
                continue;
            };
            let (Some((id, terminal)), Some(data)) = (
                terminal_of(report),
                report.get("data").and_then(Value::as_str),
            ) else {
                continue;
            };
            let mut output = terminal.output.lock().unwrap_or_else(|e| e.into_inner());
            if replace {
                output.text.clear();
                output.truncated = false;
            }
            output.push(data);
            changed.entry(id).or_insert(None);
        }
        if let Some(report) = meta.get("terminal_exit") {
            if let Some((id, terminal)) = terminal_of(report) {
                let status = exit_report(report);
                terminal.exit.send_replace(Some(status.clone()));
                changed.insert(id, Some(status));
            }
        }
        if let Some((id, _)) = meta.get("terminal_info").and_then(terminal_of) {
            changed.entry(id).or_insert(None);
        }

        for (terminal_id, exit_status) in changed {
            (self.emit)(TerminalEvent {
                terminal_id,
                exit_status,
            });
        }
    }

    /// The output and stop state the chat shows for a terminal; `None` once Pragma forgot it.
    pub fn chat_snapshot(&self, terminal_id: &str, tail: usize) -> Option<ChatTerminal> {
        let terminal = self.get(terminal_id)?;
        Some(ChatTerminal {
            snapshot: terminal.snapshot(Some(tail)),
            stoppable: terminal.owned && terminal.is_running(),
        })
    }

    fn output_tail(&self, terminal_id: &str) -> Option<String> {
        let text = self
            .get(terminal_id)?
            .snapshot(Some(RESULT_TAIL_BYTES))
            .output;
        (!text.trim().is_empty()).then_some(text)
    }
}

/// Follows the terminals in one chat's tool calls: maps the agent's terminal ids to the chat's,
/// records reported output, and keeps a finished call's output when the agent sent no other.
pub struct ToolCallTerminals {
    pub terminals: Arc<AcpTerminals>,
    pub chat_session_id: String,
    pub acp_session_id: String,
    /// The chat's terminal ids of each tool call.
    by_call: HashMap<String, Vec<String>>,
}

impl ToolCallTerminals {
    pub fn new(terminals: Arc<AcpTerminals>, chat_session_id: &str, acp_session_id: &str) -> Self {
        Self {
            terminals,
            chat_session_id: chat_session_id.to_string(),
            acp_session_id: acp_session_id.to_string(),
            by_call: HashMap::new(),
        }
    }

    pub fn apply(&mut self, update: &mut SessionUpdateDetail) {
        let new_call = matches!(update, SessionUpdateDetail::ToolCall { .. });
        let (tool_call_id, meta, content, status, raw_output) = match update {
            SessionUpdateDetail::ToolCall {
                tool_call_id,
                meta,
                content,
                status,
                ..
            } => (tool_call_id, meta, content, status, None),
            SessionUpdateDetail::ToolCallUpdate {
                tool_call_id,
                meta,
                content,
                status,
                raw_output,
                ..
            } => (tool_call_id, meta, content, status, Some(raw_output)),
            _ => return,
        };

        for item in content.iter_mut().flatten() {
            if item.kind != "terminal" {
                continue;
            }
            let Some(agent_id) = item.terminal_id.as_deref().filter(|id| !id.is_empty()) else {
                continue;
            };
            let id = self.terminals.chat_terminal_id(
                &self.chat_session_id,
                &self.acp_session_id,
                agent_id,
                new_call,
            );
            let ids = self.by_call.entry(tool_call_id.clone()).or_default();
            if !ids.contains(&id) {
                ids.push(id.clone());
            }
            item.terminal_id = Some(id);
        }
        if let Some(meta) = meta.as_ref() {
            self.terminals
                .apply_reports(&self.chat_session_id, &self.acp_session_id, meta);
        }

        let finished = matches!(status.as_deref(), Some("completed" | "failed"));
        let Some(raw_output) = raw_output else {
            return;
        };
        if !finished || raw_output.is_some() || has_text(content.as_deref()) {
            return;
        }
        let text = self.by_call.get(tool_call_id.as_str()).and_then(|ids| {
            let parts: Vec<String> = ids
                .iter()
                .filter_map(|id| self.terminals.output_tail(id))
                .collect();
            (!parts.is_empty()).then(|| parts.join("\n"))
        });
        if let Some(text) = text {
            *raw_output = Some(Value::String(text));
        }
    }
}

fn has_text(content: Option<&[ToolCallContent]>) -> bool {
    content.is_some_and(|items| items.iter().any(|item| item.content.is_some()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn tracker() -> (ToolCallTerminals, Arc<std::sync::Mutex<Vec<TerminalEvent>>>) {
        let events = Arc::new(std::sync::Mutex::new(Vec::new()));
        let sink = Arc::clone(&events);
        let terminals = Arc::new(AcpTerminals::new(Arc::new(move |event| {
            sink.lock().unwrap().push(event);
        })));
        (
            ToolCallTerminals::new(terminals, "chat-1", "session-1"),
            events,
        )
    }

    fn update(value: Value) -> SessionUpdateDetail {
        serde_json::from_value(value).unwrap()
    }

    fn terminal_ids(update: &SessionUpdateDetail) -> Vec<String> {
        match update {
            SessionUpdateDetail::ToolCall { content, .. }
            | SessionUpdateDetail::ToolCallUpdate { content, .. } => content
                .iter()
                .flatten()
                .filter_map(|item| item.terminal_id.clone())
                .collect(),
            _ => Vec::new(),
        }
    }

    #[test]
    fn codex_reports_become_a_terminal_the_chat_shows_and_keeps() {
        let (mut calls, events) = tracker();
        let mut started = update(json!({
            "sessionUpdate": "tool_call",
            "toolCallId": "call_1",
            "title": "npm test",
            "status": "in_progress",
            "content": [{ "type": "terminal", "terminalId": "call_1" }],
            "_meta": { "terminal_info": { "terminal_id": "call_1", "cwd": "/repo" } }
        }));
        calls.apply(&mut started);
        let id = terminal_ids(&started).remove(0);
        assert!(id.starts_with("term-"));

        for data in ["first\n", "second\n"] {
            calls.apply(&mut update(json!({
                "sessionUpdate": "tool_call_update",
                "toolCallId": "call_1",
                "_meta": { "terminal_output_delta": { "terminal_id": "call_1", "data": data } }
            })));
        }
        let mut done = update(json!({
            "sessionUpdate": "tool_call_update",
            "toolCallId": "call_1",
            "status": "completed",
            "_meta": { "terminal_exit": { "terminal_id": "call_1", "exit_code": 0, "signal": null } }
        }));
        calls.apply(&mut done);

        let shown = calls.terminals.chat_snapshot(&id, 1024).unwrap();
        assert_eq!(shown.snapshot.output, "first\nsecond\n");
        assert_eq!(shown.snapshot.exit_status.unwrap().exit_code, Some(0));
        assert!(!shown.stoppable);
        let SessionUpdateDetail::ToolCallUpdate { raw_output, .. } = done else {
            panic!("update");
        };
        assert_eq!(raw_output, Some(json!("first\nsecond\n")));
        let events = events.lock().unwrap();
        assert!(events.iter().all(|event| event.terminal_id == id));
        assert_eq!(
            events
                .iter()
                .filter(|event| event.exit_status.is_some())
                .count(),
            1
        );
    }

    #[test]
    fn full_output_replaces_and_the_agents_own_result_stays() {
        let (mut calls, _) = tracker();
        let mut result = update(json!({
            "sessionUpdate": "tool_call_update",
            "toolCallId": "toolu_1",
            "status": "completed",
            "rawOutput": "from the agent",
            "content": [{ "type": "terminal", "terminalId": "toolu_1" }],
            "_meta": {
                "terminal_output": { "terminal_id": "toolu_1", "data": "all of it\n" },
                "terminal_exit": { "terminal_id": "toolu_1", "exit_code": 1, "signal": null }
            }
        }));
        calls.apply(&mut result);

        let id = terminal_ids(&result).remove(0);
        let shown = calls.terminals.chat_snapshot(&id, 1024).unwrap();
        assert_eq!(shown.snapshot.output, "all of it\n");
        assert_eq!(shown.snapshot.exit_status.unwrap().exit_code, Some(1));
        let SessionUpdateDetail::ToolCallUpdate { raw_output, .. } = result else {
            panic!("update");
        };
        assert_eq!(raw_output, Some(json!("from the agent")));
    }

    #[test]
    fn a_new_call_with_a_finished_terminal_id_gets_a_new_terminal() {
        let (calls, _) = tracker();
        let terminals = &calls.terminals;
        let first = terminals.chat_terminal_id("chat-1", "session-1", "call_1", true);
        assert_eq!(
            terminals.chat_terminal_id("chat-1", "session-1", "call_1", true),
            first,
            "a running terminal keeps its id"
        );
        terminals
            .get(&first)
            .unwrap()
            .exit
            .send_replace(Some(ExitStatus {
                exit_code: Some(0),
                signal: None,
            }));

        assert_eq!(
            terminals.chat_terminal_id("chat-1", "session-1", "call_1", false),
            first
        );
        let second = terminals.chat_terminal_id("chat-1", "session-1", "call_1", true);
        assert_ne!(second, first);
        assert_ne!(
            terminals.chat_terminal_id("chat-2", "session-2", "call_1", false),
            second,
            "chats do not share terminals"
        );
    }
}
