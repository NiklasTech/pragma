//! Subagents an agent starts on its own, reported as child sessions of the chat's session.

use std::collections::HashSet;

use super::manager::{extract_text, session_update_to_chunk};
use super::types::{ContentBlock, SessionUpdate, SessionUpdateDetail};
use crate::commands::ai::{StreamChunk, SubagentReport};

/// The subagent sessions announced under one root session.
pub(super) struct Subagents {
    root: String,
    children: HashSet<String>,
    /// Messages between sessions arrive once in each session's view; one is enough.
    messages: HashSet<String>,
}

/// Where an update of the agent goes.
pub(super) enum Routed {
    /// An update of the chat's own session.
    Own(SessionUpdateDetail),
    /// A chunk that reports on a subagent.
    Subagent(StreamChunk),
    /// An update of a session this chat does not know, or one a subagent card does not show.
    Dropped,
}

impl Subagents {
    pub(super) fn new(root: &str) -> Self {
        Self {
            root: root.to_string(),
            children: HashSet::new(),
            messages: HashSet::new(),
        }
    }

    fn knows(&self, session_id: &str) -> bool {
        session_id == self.root || self.children.contains(session_id)
    }

    pub(super) fn route(&mut self, update: SessionUpdate) -> Routed {
        if !self.knows(&update.session_id) {
            return Routed::Dropped;
        }
        if let SessionUpdateDetail::SubagentUpdate {
            session_id,
            title,
            description,
            state,
        } = update.update
        {
            self.children.insert(session_id.clone());
            let (state, stop_reason) = match state {
                Some(state) => (Some(state.state), state.stop_reason),
                None => (None, None),
            };
            return Routed::Subagent(report(SubagentReport {
                id: session_id,
                title,
                description,
                state,
                stop_reason,
                ..SubagentReport::default()
            }));
        }
        if let SessionUpdateDetail::SessionMessage {
            message_id,
            sender_session_id,
            recipient_session_id,
            content,
        } = update.update
        {
            return self.message(message_id, sender_session_id, recipient_session_id, content);
        }
        if update.session_id == self.root {
            return Routed::Own(update.update);
        }
        child_output(update.session_id, update.update)
    }
}

impl Subagents {
    /// A task handed to a subagent, or a report a subagent hands back.
    fn message(
        &mut self,
        message_id: Option<String>,
        sender: Option<String>,
        recipient: Option<String>,
        content: Vec<ContentBlock>,
    ) -> Routed {
        let (Some(sender), Some(recipient)) = (sender, recipient) else {
            return Routed::Dropped;
        };
        if sender == recipient {
            return Routed::Dropped;
        }
        if let Some(id) = message_id {
            // A foreground subagent's answer also comes as its own agent message.
            if id.ends_with(":reply") || !self.messages.insert(id) {
                return Routed::Dropped;
            }
        }
        let text: String = content.into_iter().map(extract_text).collect();
        if self.children.contains(&recipient) {
            return Routed::Subagent(report(SubagentReport {
                id: recipient,
                prompt: Some(text),
                ..SubagentReport::default()
            }));
        }
        if self.children.contains(&sender) {
            return Routed::Subagent(report(SubagentReport {
                id: sender,
                update: Some(Box::new(StreamChunk {
                    text: Some(text),
                    ..StreamChunk::default()
                })),
                ..SubagentReport::default()
            }));
        }
        Routed::Dropped
    }
}

fn report(subagent: SubagentReport) -> StreamChunk {
    StreamChunk {
        subagent: Some(subagent),
        ..StreamChunk::default()
    }
}

/// A subagent's own output; its turn end, usage and errors never end the chat's turn.
fn child_output(id: String, detail: SessionUpdateDetail) -> Routed {
    match detail {
        SessionUpdateDetail::UserMessageChunk { content } => {
            Routed::Subagent(report(SubagentReport {
                id,
                prompt: Some(extract_text(content)),
                ..SubagentReport::default()
            }))
        }
        SessionUpdateDetail::AgentMessageChunk { .. }
        | SessionUpdateDetail::AgentThoughtChunk { .. }
        | SessionUpdateDetail::ToolCall { .. }
        | SessionUpdateDetail::ToolCallUpdate { .. } => Routed::Subagent(report(SubagentReport {
            id,
            update: Some(Box::new(session_update_to_chunk(detail))),
            ..SubagentReport::default()
        })),
        _ => Routed::Dropped,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    fn update(value: Value) -> SessionUpdate {
        serde_json::from_value(value).expect("a session update")
    }

    fn subagent(routed: Routed) -> SubagentReport {
        match routed {
            Routed::Subagent(chunk) => chunk.subagent.expect("a subagent report"),
            _ => panic!("expected a subagent report"),
        }
    }

    #[test]
    fn announces_a_subagent_and_routes_its_output() {
        let mut subagents = Subagents::new("root");
        let announced = subagent(subagents.route(update(json!({
            "sessionId": "root",
            "update": {
                "sessionUpdate": "subagent_update",
                "sessionId": "child",
                "title": "Explore",
                "description": "Find the config loader",
                "state": { "state": "running" }
            }
        }))));
        assert_eq!(announced.id, "child");
        assert_eq!(announced.title.as_deref(), Some("Explore"));
        assert_eq!(announced.state.as_deref(), Some("running"));

        let prompt = subagent(subagents.route(update(json!({
            "sessionId": "child",
            "update": { "sessionUpdate": "user_message_chunk", "content": { "type": "text", "text": "Look in src" } }
        }))));
        assert_eq!(prompt.prompt.as_deref(), Some("Look in src"));

        let tool = subagent(subagents.route(update(json!({
            "sessionId": "child",
            "update": { "sessionUpdate": "tool_call", "toolCallId": "t1", "title": "Read config.ts", "status": "pending" }
        }))));
        let chunk = tool.update.expect("the subagent's own output");
        assert_eq!(chunk.tool_details.expect("details")[0].tool_call_id, "t1");
    }

    #[test]
    fn keeps_the_turn_of_the_chat_running_when_a_subagent_ends() {
        let mut subagents = Subagents::new("root");
        subagents.route(update(json!({
            "sessionId": "root",
            "update": { "sessionUpdate": "subagent_update", "sessionId": "child" }
        })));
        let ended = subagents.route(update(json!({
            "sessionId": "child",
            "update": { "sessionUpdate": "turn_ended" }
        })));
        assert!(matches!(ended, Routed::Dropped));
        let done = subagent(subagents.route(update(json!({
            "sessionId": "root",
            "update": {
                "sessionUpdate": "subagent_update",
                "sessionId": "child",
                "state": { "state": "idle", "stopReason": "end_turn" }
            }
        }))));
        assert_eq!(done.stop_reason.as_deref(), Some("end_turn"));
    }

    #[test]
    fn drops_sessions_it_does_not_know_and_passes_its_own() {
        let mut subagents = Subagents::new("root");
        let stranger = subagents.route(update(json!({
            "sessionId": "other",
            "update": { "sessionUpdate": "agent_message_chunk", "content": { "type": "text", "text": "hi" } }
        })));
        assert!(matches!(stranger, Routed::Dropped));
        let own = subagents.route(update(json!({
            "sessionId": "root",
            "update": { "sessionUpdate": "agent_message_chunk", "content": { "type": "text", "text": "hi" } }
        })));
        assert!(matches!(own, Routed::Own(_)));
    }

    #[test]
    fn takes_a_task_and_a_report_once_from_the_two_views() {
        let mut subagents = Subagents::new("root");
        subagents.route(update(json!({
            "sessionId": "root",
            "update": { "sessionUpdate": "subagent_update", "sessionId": "child" }
        })));
        let message = |session: &str, from: &str, to: &str, id: &str, text: &str| {
            update(json!({
                "sessionId": session,
                "update": {
                    "sessionUpdate": "session_message",
                    "messageId": id,
                    "senderSessionId": from,
                    "recipientSessionId": to,
                    "content": [{ "type": "text", "text": text }]
                }
            }))
        };
        let task = subagent(subagents.route(message(
            "root",
            "root",
            "child",
            "toolu_1",
            "List the files",
        )));
        assert_eq!(task.id, "child");
        assert_eq!(task.prompt.as_deref(), Some("List the files"));
        assert!(matches!(
            subagents.route(message(
                "child",
                "root",
                "child",
                "toolu_1",
                "List the files"
            )),
            Routed::Dropped
        ));
        let handback =
            subagent(subagents.route(message("child", "child", "root", "toolu_2", "Two files")));
        let text = handback.update.and_then(|chunk| chunk.text);
        assert_eq!(text.as_deref(), Some("Two files"));
        assert!(matches!(
            subagents.route(message(
                "root",
                "child",
                "root",
                "toolu_3:reply",
                "Two files"
            )),
            Routed::Dropped
        ));
    }
}
