use std::collections::HashMap;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter};
use tokio::sync::{oneshot, Mutex};

use super::error::{AcpError, Result};
use super::tool_calls::diffs;
use super::types::{
    PermissionOption, PermissionOutcome, RequestPermissionRequest, RequestPermissionResponse,
};
use crate::commands::ai::ToolCallDiff;

const CANCELLED_EVENT: &str = "acp_permission_cancelled";
/// Kimi answers to this id when it sends no options of the standard kinds.
const LEGACY_APPROVE_OPTION: &str = "approve_once";

/// How the user answered a permission request.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ApprovalDecision {
    Allow,
    AllowAlways,
    Deny,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ApprovalEvent {
    session_id: String,
    chat_session_id: String,
    tool_call_id: String,
    tool_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    args: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    description: Option<String>,
    /// The agent's own name for "always allow", when it offers one.
    #[serde(skip_serializing_if = "Option::is_none")]
    always_label: Option<String>,
    /// The file changes the agent asks to make, so the person sees what they allow.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    diffs: Vec<ToolCallDiff>,
}

/// The option that carries a decision, preferring the exact kind the agent offers.
fn pick_option(options: &[PermissionOption], decision: ApprovalDecision) -> Option<String> {
    let kinds: &[&str] = match decision {
        ApprovalDecision::Allow => &["allow_once"],
        ApprovalDecision::AllowAlways => &["allow_always", "allow_once"],
        ApprovalDecision::Deny => &["reject_once"],
    };
    kinds.iter().find_map(|kind| {
        options
            .iter()
            .find(|option| option.kind == *kind)
            .map(|option| option.option_id.clone())
    })
}

/// The permission requests of a chat that the cancel of its turn answered.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CancelledEvent {
    chat_session_id: String,
    tool_call_ids: Vec<String>,
}

/// What a permission request ends with: the user's decision, or the cancel of the turn.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Answer {
    Decided(ApprovalDecision),
    Cancelled,
}

/// Permission requests that wait for the user, by tool call id, with the chat they belong to.
#[derive(Default)]
struct PendingApprovals {
    requests: HashMap<String, (String, oneshot::Sender<Answer>)>,
}

impl PendingApprovals {
    fn add(&mut self, chat_session_id: &str, tool_call_id: &str) -> oneshot::Receiver<Answer> {
        let (tx, rx) = oneshot::channel();
        self.requests
            .insert(tool_call_id.to_string(), (chat_session_id.to_string(), tx));
        rx
    }

    fn answer(&mut self, tool_call_id: &str, decision: ApprovalDecision) -> bool {
        match self.requests.remove(tool_call_id) {
            Some((_, tx)) => {
                let _ = tx.send(Answer::Decided(decision));
                true
            }
            None => false,
        }
    }

    /// Answers every request of a chat as cancelled and returns their tool call ids.
    fn cancel_chat(&mut self, chat_session_id: &str) -> Vec<String> {
        let ids: Vec<String> = self
            .requests
            .iter()
            .filter(|(_, (chat, _))| chat == chat_session_id)
            .map(|(id, _)| id.clone())
            .collect();
        for id in &ids {
            if let Some((_, tx)) = self.requests.remove(id) {
                let _ = tx.send(Answer::Cancelled);
            }
        }
        ids
    }
}

/// The agent's answer; a request nobody can answer any more counts as cancelled.
fn answer_response(options: &[PermissionOption], answer: Option<Answer>) -> Result<Value> {
    match answer {
        Some(Answer::Decided(decision)) => response_for(options, decision),
        Some(Answer::Cancelled) | None => Ok(serde_json::to_value(RequestPermissionResponse {
            outcome: PermissionOutcome::Cancelled,
        })?),
    }
}

fn response_for(options: &[PermissionOption], decision: ApprovalDecision) -> Result<Value> {
    let option_id = match pick_option(options, decision) {
        Some(option_id) => option_id,
        None if decision == ApprovalDecision::Deny => return Err(AcpError::ApprovalRejected),
        None => LEGACY_APPROVE_OPTION.to_string(),
    };
    let response = RequestPermissionResponse {
        outcome: PermissionOutcome::Selected { option_id },
    };
    Ok(serde_json::to_value(&response)?)
}

#[derive(Clone)]
pub struct ApprovalBridge {
    app_handle: AppHandle,
    pending: Arc<Mutex<PendingApprovals>>,
}

impl ApprovalBridge {
    pub fn new(app_handle: AppHandle) -> Self {
        Self {
            app_handle,
            pending: Arc::new(Mutex::new(PendingApprovals::default())),
        }
    }

    pub async fn request_permission(
        &self,
        params: Option<Value>,
        chat_session_id: &str,
    ) -> Result<Value> {
        let req: RequestPermissionRequest = serde_json::from_value(params.unwrap_or(Value::Null))?;

        let tool_call_id = req.tool_call.tool_call_id.clone();
        let tool_name = req.tool_call.title.clone();
        // Best-effort args: prefer the first text content entry, fall back to rawInput.
        let args = req.tool_call.content.iter().find_map(|c| match &c.content {
            Some(super::types::ContentBlock::Text { text }) => {
                Some(serde_json::Value::String(text.clone()))
            }
            _ => None,
        });
        let diffs = diffs(&req.tool_call.content);
        let always_label = req
            .options
            .iter()
            .find(|option| option.kind == "allow_always")
            .map(|option| option.name.clone());

        let rx = self
            .pending
            .lock()
            .await
            .add(chat_session_id, &tool_call_id);

        let event = ApprovalEvent {
            session_id: req.session_id,
            chat_session_id: chat_session_id.to_string(),
            tool_call_id: tool_call_id.clone(),
            tool_name,
            args,
            description: None,
            always_label,
            diffs,
        };

        self.app_handle
            .emit("acp_request_permission", event)
            .map_err(|e| AcpError::Protocol(format!("failed to emit approval event: {e}")))?;

        // Waits like the CLI in a terminal does, until the user decides or the turn is cancelled.
        answer_response(&req.options, rx.await.ok())
    }

    pub async fn respond(&self, tool_call_id: &str, decision: ApprovalDecision) -> Result<()> {
        if self.pending.lock().await.answer(tool_call_id, decision) {
            Ok(())
        } else {
            Err(AcpError::Protocol(format!(
                "no pending approval for tool_call_id {tool_call_id}"
            )))
        }
    }

    /// Answers a chat's open permission requests as cancelled and tells the UI to drop them.
    pub async fn cancel_chat(&self, chat_session_id: &str) {
        let tool_call_ids = self.pending.lock().await.cancel_chat(chat_session_id);
        if tool_call_ids.is_empty() {
            return;
        }
        let _ = self.app_handle.emit(
            CANCELLED_EVENT,
            CancelledEvent {
                chat_session_id: chat_session_id.to_string(),
                tool_call_ids,
            },
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn option(option_id: &str, kind: &str) -> PermissionOption {
        PermissionOption {
            option_id: option_id.to_string(),
            name: option_id.to_string(),
            kind: kind.to_string(),
        }
    }

    fn selected(value: Value) -> String {
        value["outcome"]["optionId"]
            .as_str()
            .unwrap_or_default()
            .to_string()
    }

    #[test]
    fn each_decision_selects_the_option_of_its_kind() {
        let options = vec![
            option("always", "allow_always"),
            option("once", "allow_once"),
            option("no", "reject_once"),
        ];
        let pick = |decision| response_for(&options, decision).map(selected).ok();
        assert_eq!(pick(ApprovalDecision::Allow).as_deref(), Some("once"));
        assert_eq!(
            pick(ApprovalDecision::AllowAlways).as_deref(),
            Some("always")
        );
        assert_eq!(pick(ApprovalDecision::Deny).as_deref(), Some("no"));
    }

    #[test]
    fn always_falls_back_to_once_and_deny_without_option_rejects() {
        let options = vec![option("once", "allow_once")];
        let always = response_for(&options, ApprovalDecision::AllowAlways).map(selected);
        assert_eq!(always.ok().as_deref(), Some("once"));
        assert!(matches!(
            response_for(&options, ApprovalDecision::Deny),
            Err(AcpError::ApprovalRejected)
        ));
    }

    #[tokio::test]
    async fn a_cancel_answers_only_the_requests_of_its_chat() {
        let mut pending = PendingApprovals::default();
        let first = pending.add("chat-1", "t1");
        let second = pending.add("chat-1", "t2");
        let other = pending.add("chat-2", "t3");

        let mut cancelled = pending.cancel_chat("chat-1");
        cancelled.sort();

        assert_eq!(cancelled, vec!["t1".to_string(), "t2".to_string()]);
        assert_eq!(first.await.ok(), Some(Answer::Cancelled));
        assert_eq!(second.await.ok(), Some(Answer::Cancelled));
        assert!(pending.answer("t3", ApprovalDecision::Allow));
        assert_eq!(
            other.await.ok(),
            Some(Answer::Decided(ApprovalDecision::Allow))
        );
        assert!(!pending.answer("t1", ApprovalDecision::Allow));
    }

    #[test]
    fn a_cancelled_or_dropped_request_tells_the_agent_it_was_cancelled() {
        let options = vec![option("once", "allow_once")];
        for answer in [Some(Answer::Cancelled), None] {
            let response = answer_response(&options, answer).unwrap();
            assert_eq!(response["outcome"]["outcome"], "cancelled");
        }
        let allowed = answer_response(&options, Some(Answer::Decided(ApprovalDecision::Allow)));
        assert_eq!(allowed.map(selected).ok().as_deref(), Some("once"));
    }

    #[test]
    fn agents_without_options_get_the_legacy_approve_id() {
        let allow = response_for(&[], ApprovalDecision::Allow).map(selected);
        assert_eq!(allow.ok().as_deref(), Some(LEGACY_APPROVE_OPTION));
    }

    #[test]
    fn permission_requests_carry_their_diff_and_may_leave_out_content() {
        let edit: RequestPermissionRequest = serde_json::from_value(serde_json::json!({
            "sessionId": "s1",
            "options": [{ "optionId": "allow", "name": "Allow", "kind": "allow_once" }],
            "toolCall": {
                "toolCallId": "t1",
                "title": "Edit a.ts",
                "rawInput": { "file_path": "/repo/a.ts" },
                "content": [{ "type": "diff", "path": "/repo/a.ts", "oldText": "a", "newText": "b" }]
            }
        }))
        .expect("edit request");
        let bare: RequestPermissionRequest = serde_json::from_value(serde_json::json!({
            "sessionId": "s1",
            "options": [],
            "toolCall": { "toolCallId": "t2" }
        }))
        .expect("request without title and content");

        let found = diffs(&edit.tool_call.content);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].path, "/repo/a.ts");
        assert!(bare.tool_call.content.is_empty());
    }
}
