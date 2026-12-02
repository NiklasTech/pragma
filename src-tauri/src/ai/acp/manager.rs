use std::collections::HashMap;
use std::sync::Arc;

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager};
use tokio::process::Child;
use tokio::sync::{mpsc, Mutex};
use tokio::task::JoinHandle;

use super::approval_bridge::{ApprovalBridge, ApprovalDecision};
use super::client::{
    AcpClient, AcpClientConfig, Notification, RequestOptions, ReverseRpcRequest, DEFAULT_TIMEOUT_MS,
};
use super::config_options::{parse_config_options, SessionConfigOption};
use super::continuation::{continue_method, replay_transcript, ReplayedMessage};
use super::error::{AcpError, Result};
use super::fs_bridge::handle_fs_request;
use super::mcp_bridge::configs_to_acp_servers;
use super::modes::{keep_modes, with_modes, MODE_OPTION_ID};
use super::reported_terminals::{ChatTerminal, ToolCallTerminals};
use super::session_info::{SessionInfo, SessionInfoSink, SharedSessionInfo};
use super::sign_in::{
    auth_methods, is_auth_required, AuthMethodInfo, EndOnError, SIGN_IN_TIMEOUT_MS,
};
use super::subagents::{Routed, Subagents};
use super::terminals::{is_terminal_method, AcpTerminals, TerminalScope, TERMINAL_EVENT};
use super::tool_calls::{tool_call_chunk, ToolCallReport};
use super::tools_bridge::handle_tool_call;
use super::types::{
    ClientCapabilities, ContentBlock, FsCapabilities, InitializeRequest, NewSessionRequest,
    PromptContent, PromptRequest, SessionUpdate, SessionUpdateDetail,
};
use super::usage::{context_usage, prompt_usage};
use crate::ai::child_sessions::ChildSessionServer;
use crate::ai::cli::{enriched_path, get_manifest};
use crate::commands::ai::StreamChunk;
use crate::modules::process_end::end_groups;
use crate::platform::resolve_on_path;

const ACP_PROTOCOL_VERSION: u64 = 1;
const CONFIG_OPTIONS_EVENT: &str = "acp_config_options";

type SharedConfigOptions = Arc<Mutex<Vec<SessionConfigOption>>>;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ConfigOptionsEvent {
    chat_session_id: String,
    options: Vec<SessionConfigOption>,
}

pub struct AcpSession {
    client: AcpClient,
    child: Child,
    #[allow(dead_code)]
    cwd: String,
    acp_session_id: String,
    accepts_images: bool,
    /// Whether the agent has not seen the chat yet, so the next prompt carries its history.
    needs_history: bool,
    /// The conversation a load replayed, kept until the chat that asked for it takes it.
    replayed: Option<Vec<ReplayedMessage>>,
    current_chunk_tx: Arc<Mutex<Option<mpsc::Sender<StreamChunk>>>>,
    config_options: SharedConfigOptions,
    session_info: SharedSessionInfo,
    _notification_handle: JoinHandle<()>,
    _reverse_rpc_handle: JoinHandle<()>,
}

/// What the agent of a chat starts with.
pub struct SessionStart<'a> {
    pub provider_id: &'a str,
    pub cwd: &'a str,
    pub chat_session_id: &'a str,
    pub allow_child_sessions: bool,
    /// MCP servers the session may use; `None` allows all of them.
    pub mcp_server_ids: Option<&'a [String]>,
    /// The CLI account's config folder; `None` runs the default account.
    pub account_dir: Option<&'a str>,
    /// The agent's id of a conversation to continue instead of starting a new one.
    pub resume_session_id: Option<&'a str>,
    /// Load the conversation and keep its replay, for a chat that does not show it yet.
    pub replay_history: bool,
    /// A sign-in method of the agent to run before the session starts.
    pub sign_in_method: Option<&'a str>,
}

pub struct AcpSessionManager {
    app_handle: AppHandle,
    approval_bridge: ApprovalBridge,
    sessions: Mutex<HashMap<String, AcpSession>>,
    /// The sign-in methods of chats whose agent needs a signed-in account first.
    sign_ins: Mutex<HashMap<String, Vec<AuthMethodInfo>>>,
    terminals: Arc<AcpTerminals>,
}

impl AcpSessionManager {
    pub fn new(app_handle: AppHandle) -> Self {
        let approval_bridge = ApprovalBridge::new(app_handle.clone());
        let emitter = app_handle.clone();
        let terminals = Arc::new(AcpTerminals::new(Arc::new(move |event| {
            let _ = emitter.emit(TERMINAL_EVENT, event);
        })));
        Self {
            app_handle,
            approval_bridge,
            sessions: Mutex::new(HashMap::new()),
            sign_ins: Mutex::new(HashMap::new()),
            terminals,
        }
    }

    pub async fn has_session(&self, chat_session_id: &str) -> bool {
        let sessions = self.sessions.lock().await;
        sessions.contains_key(chat_session_id)
    }

    pub async fn start_session(&self, start: SessionStart<'_>) -> Result<String> {
        let SessionStart {
            provider_id,
            cwd,
            chat_session_id,
            allow_child_sessions,
            mcp_server_ids,
            account_dir,
            resume_session_id,
            replay_history,
            sign_in_method,
        } = start;
        let manifest = get_manifest(provider_id)
            .ok_or_else(|| AcpError::Spawn(format!("unknown provider: {provider_id}")))?;

        let mut cmd_parts = shellwords::split(&manifest.chat_cmd)
            .map_err(|e| AcpError::Spawn(format!("invalid chat command: {e}")))?;
        if cmd_parts.is_empty() {
            return Err(AcpError::Spawn("empty chat command".to_string()));
        }

        let path_var = enriched_path();
        let mut env = process_env_with_path(&path_var);
        if let Some(manifest_env) = &manifest.env {
            for (key, value) in manifest_env {
                env.insert(key.clone(), value.clone());
            }
        }
        if let Some(path_env) = &manifest.path_env {
            for (key, binary) in path_env {
                if let Some(resolved) = resolve_on_path(binary, &path_var) {
                    env.insert(key.clone(), resolved.to_string_lossy().to_string());
                }
            }
        }
        if let Some(config_dir) = account_dir {
            let launch = crate::ai::cli_accounts::CliAccountLaunch {
                provider_id: provider_id.to_string(),
                config_dir: config_dir.to_string(),
            };
            let (var, dir) =
                crate::ai::cli_accounts::account_env(&launch).map_err(AcpError::Spawn)?;
            env.insert(var.to_string(), dir.to_string_lossy().into_owned());
        }

        let config = AcpClientConfig {
            command: cmd_parts.remove(0),
            args: cmd_parts,
            env,
            request_timeout_ms: Some(DEFAULT_TIMEOUT_MS),
        };

        let (client, child, mut notifications, reverse_requests) = AcpClient::start(config).await?;
        let mut end_on_error = EndOnError::new(child.id());

        let init_response = client
            .request(
                "initialize",
                Some(serde_json::to_value(InitializeRequest {
                    protocol_version: ACP_PROTOCOL_VERSION,
                    client_capabilities: ClientCapabilities {
                        fs: Some(FsCapabilities {
                            read_text_file: true,
                            write_text_file: true,
                        }),
                        terminal: true,
                        subagents: Some(serde_json::json!({})),
                        // Claude then reports its commands' output like Codex does.
                        meta: Some(serde_json::json!({
                            "terminal_output": true,
                            "terminal_output_delta": true,
                        })),
                        ..Default::default()
                    },
                })?),
                Default::default(),
            )
            .await?;
        let methods = auth_methods(&init_response);
        if let Some(method_id) = sign_in_method {
            if !methods.iter().any(|method| method.id == method_id) {
                return Err(AcpError::Protocol(format!(
                    "unknown sign-in method {method_id}"
                )));
            }
            client
                .request(
                    "authenticate",
                    Some(serde_json::json!({ "methodId": method_id })),
                    RequestOptions {
                        timeout_ms: Some(SIGN_IN_TIMEOUT_MS),
                        ..Default::default()
                    },
                )
                .await?;
        }
        let accepts_images = init_response
            .pointer("/agentCapabilities/promptCapabilities/image")
            .and_then(Value::as_bool)
            .unwrap_or(false);

        let mut mcp_servers = self.load_mcp_servers(mcp_server_ids).await;
        if allow_child_sessions {
            if let Some(server) = self
                .app_handle
                .try_state::<ChildSessionServer>()
                .and_then(|state| state.mcp_server(chat_session_id))
            {
                mcp_servers.push(server);
            }
        }
        // A stored session the agent can no longer continue starts over with the chat's history.
        let mut continued = None;
        let mut replayed = None;
        if let (Some(session_id), Some(method)) = (
            resume_session_id,
            continue_method(&init_response, replay_history),
        ) {
            let request = serde_json::json!({
                "sessionId": session_id,
                "cwd": cwd,
                "mcpServers": mcp_servers,
            });
            if let Ok(response) = client
                .request(method.rpc_method(), Some(request), Default::default())
                .await
            {
                // A load replays the history before it answers, so the replay is queued by now.
                let mut updates = Vec::new();
                while let Ok(notification) = notifications.try_recv() {
                    if notification.method == "session/update" {
                        updates.extend(notification.params);
                    }
                }
                if replay_history {
                    replayed = Some(replay_transcript(&updates, session_id));
                }
                continued = Some((session_id.to_string(), response));
            }
        }
        let needs_history = continued.is_none();

        let (acp_session_id, new_session_resp) = match continued {
            Some(continued) => continued,
            None => {
                let new_session_req = NewSessionRequest {
                    cwd: cwd.to_string(),
                    mcp_servers: Some(mcp_servers),
                };
                let response = match client
                    .request(
                        "session/new",
                        Some(serde_json::to_value(new_session_req)?),
                        Default::default(),
                    )
                    .await
                {
                    Err(error) if is_auth_required(&error) && !methods.is_empty() => {
                        self.sign_ins
                            .lock()
                            .await
                            .insert(chat_session_id.to_string(), methods);
                        return Err(AcpError::SignInRequired(manifest.name.clone()));
                    }
                    other => other?,
                };
                let session_id = response
                    .get("sessionId")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| {
                        AcpError::Protocol("missing sessionId in session/new response".to_string())
                    })?
                    .to_string();
                (session_id, response)
            }
        };

        let cwd = cwd.to_string();
        let current_chunk_tx: Arc<Mutex<Option<mpsc::Sender<StreamChunk>>>> =
            Arc::new(Mutex::new(None));
        let config_options: SharedConfigOptions = Arc::new(Mutex::new(with_modes(
            parse_config_options(
                new_session_resp
                    .get("configOptions")
                    .unwrap_or(&Value::Null),
            ),
            new_session_resp.get("modes"),
        )));
        let session_info: SharedSessionInfo = Arc::new(Mutex::new(SessionInfo {
            session_id: acp_session_id.clone(),
            ..SessionInfo::default()
        }));

        let notification_handle = spawn_notification_handler(
            current_chunk_tx.clone(),
            acp_session_id.clone(),
            notifications,
            ConfigOptionsSink {
                app_handle: self.app_handle.clone(),
                chat_session_id: chat_session_id.to_string(),
                options: config_options.clone(),
            },
            SessionInfoSink {
                app_handle: self.app_handle.clone(),
                chat_session_id: chat_session_id.to_string(),
                info: session_info.clone(),
            },
            ToolCallTerminals::new(
                Arc::clone(&self.terminals),
                chat_session_id,
                &acp_session_id,
            ),
        );

        let reverse_rpc_handle = spawn_reverse_rpc_handler(
            ReverseContext {
                approval_bridge: self.approval_bridge.clone(),
                terminals: Arc::clone(&self.terminals),
                cwd: cwd.clone(),
                chat_session_id: chat_session_id.to_string(),
                acp_session_id: acp_session_id.clone(),
            },
            reverse_requests,
        );

        let session = AcpSession {
            client,
            child,
            cwd,
            acp_session_id: acp_session_id.clone(),
            accepts_images,
            needs_history,
            replayed,
            current_chunk_tx,
            config_options,
            session_info,
            _notification_handle: notification_handle,
            _reverse_rpc_handle: reverse_rpc_handle,
        };

        {
            let mut sessions = self.sessions.lock().await;
            sessions.insert(chat_session_id.to_string(), session);
        }
        self.sign_ins.lock().await.remove(chat_session_id);
        end_on_error.disarm();

        Ok(acp_session_id)
    }

    /// Ends the agent of a chat that is gone; a chat without one is fine.
    pub async fn stop_session(&self, chat_session_id: &str) {
        let session = self.sessions.lock().await.remove(chat_session_id);
        let Some(mut session) = session else {
            return;
        };
        self.terminals.release_chat(chat_session_id);
        self.approval_bridge.cancel_chat(chat_session_id).await;
        if let Some(group) = session.child.id() {
            tokio::task::spawn_blocking(move || end_groups(&[group]));
        }
        // Reaps the process, so the group counts as gone once it ended.
        tokio::spawn(async move {
            let _ = session.child.wait().await;
        });
    }

    /// Forgets every session and returns the process groups of their agents to end.
    pub async fn take_groups(&self) -> Vec<u32> {
        let sessions: Vec<AcpSession> = self
            .sessions
            .lock()
            .await
            .drain()
            .map(|(_, session)| session)
            .collect();
        let mut groups: Vec<u32> = sessions
            .iter()
            .filter_map(|session| session.child.id())
            .collect();
        groups.extend(self.terminals.take_groups());
        for mut session in sessions {
            tokio::spawn(async move {
                let _ = session.child.wait().await;
            });
        }
        groups
    }

    /// Whether the agent advertised image prompts; `None` until its session started.
    pub async fn accepts_images(&self, chat_session_id: &str) -> Option<bool> {
        let sessions = self.sessions.lock().await;
        sessions
            .get(chat_session_id)
            .map(|session| session.accepts_images)
    }

    /// The conversation a `replay_history` start loaded; `None` when the agent could not load it.
    pub async fn take_replayed(&self, chat_session_id: &str) -> Option<Vec<ReplayedMessage>> {
        let mut sessions = self.sessions.lock().await;
        sessions.get_mut(chat_session_id)?.replayed.take()
    }

    /// The sign-in methods of a chat whose agent asked for a signed-in account.
    pub async fn sign_in_methods(&self, chat_session_id: &str) -> Vec<AuthMethodInfo> {
        self.sign_ins
            .lock()
            .await
            .get(chat_session_id)
            .cloned()
            .unwrap_or_default()
    }

    /// Whether the next prompt must carry the chat's history; true only once per new session.
    pub async fn take_needs_history(&self, chat_session_id: &str) -> bool {
        let mut sessions = self.sessions.lock().await;
        sessions
            .get_mut(chat_session_id)
            .is_some_and(|session| std::mem::take(&mut session.needs_history))
    }

    pub async fn send_prompt(
        &self,
        chat_session_id: &str,
        messages: Vec<PromptContent>,
    ) -> Result<mpsc::Receiver<StreamChunk>> {
        let (tx, rx) = mpsc::channel::<StreamChunk>(32);

        let mut sessions = self.sessions.lock().await;
        let session = sessions
            .get_mut(chat_session_id)
            .ok_or_else(|| AcpError::Protocol(format!("no ACP session for {chat_session_id}")))?;

        *session.current_chunk_tx.lock().await = Some(tx.clone());

        let req = PromptRequest {
            session_id: session.acp_session_id.clone(),
            prompt: messages,
        };

        let _acp_session_id = session.acp_session_id.clone();

        let client = session.client.clone();

        tokio::spawn(async move {
            let result = client
                .request(
                    "session/prompt",
                    Some(serde_json::to_value(req).unwrap_or(Value::Null)),
                    RequestOptions {
                        no_timeout: true,
                        ..Default::default()
                    },
                )
                .await;
            match &result {
                Ok(_value) => {}
                Err(_e) => {}
            }
            // Signal stream end once the prompt RPC completes. Turn-ended notifications
            // may arrive earlier; the frontend ignores chunks after the first done.
            let usage = result.as_ref().ok().and_then(prompt_usage);
            let _ = tx
                .send(StreamChunk {
                    error: result.err().map(|e| e.to_string()),
                    done: true,
                    usage,
                    ..StreamChunk::default()
                })
                .await;
        });

        Ok(rx)
    }

    pub async fn cancel(&self, chat_session_id: &str) -> Result<()> {
        let sessions = self.sessions.lock().await;
        let session = sessions
            .get(chat_session_id)
            .ok_or_else(|| AcpError::Protocol(format!("no ACP session for {chat_session_id}")))?;

        session
            .client
            .notify(
                "session/cancel",
                Some(serde_json::json!({ "sessionId": session.acp_session_id })),
            )
            .await?;
        drop(sessions);
        self.approval_bridge.cancel_chat(chat_session_id).await;
        Ok(())
    }

    pub async fn config_options(&self, chat_session_id: &str) -> Result<Vec<SessionConfigOption>> {
        let sessions = self.sessions.lock().await;
        let session = sessions
            .get(chat_session_id)
            .ok_or_else(|| AcpError::Protocol(format!("no ACP session for {chat_session_id}")))?;
        let options = session.config_options.lock().await.clone();
        Ok(options)
    }

    /// The commands and plan the agent reported last; empty until it reports them.
    pub async fn session_info(&self, chat_session_id: &str) -> Result<SessionInfo> {
        let shared = {
            let sessions = self.sessions.lock().await;
            sessions
                .get(chat_session_id)
                .ok_or_else(|| AcpError::Protocol(format!("no ACP session for {chat_session_id}")))?
                .session_info
                .clone()
        };
        let info = shared.lock().await.clone();
        Ok(info)
    }

    pub async fn set_config_option(
        &self,
        chat_session_id: &str,
        config_id: &str,
        value: &str,
    ) -> Result<Vec<SessionConfigOption>> {
        let (client, acp_session_id, shared) = {
            let sessions = self.sessions.lock().await;
            let session = sessions.get(chat_session_id).ok_or_else(|| {
                AcpError::Protocol(format!("no ACP session for {chat_session_id}"))
            })?;
            (
                session.client.clone(),
                session.acp_session_id.clone(),
                session.config_options.clone(),
            )
        };

        let known = shared.lock().await.iter().any(|option| {
            option.id == config_id && option.options.iter().any(|choice| choice.value == value)
        });
        if !known {
            return Err(AcpError::Protocol(format!(
                "unknown value {value} for config option {config_id}"
            )));
        }

        // Session modes go through their own method; the agent knows no option for them.
        let (method, params) = if config_id == MODE_OPTION_ID {
            (
                "session/set_mode",
                serde_json::json!({ "sessionId": acp_session_id, "modeId": value }),
            )
        } else {
            (
                "session/set_config_option",
                serde_json::json!({
                    "sessionId": acp_session_id,
                    "configId": config_id,
                    "value": value,
                }),
            )
        };
        let response = client
            .request(method, Some(params), Default::default())
            .await?;

        let options = parse_config_options(response.get("configOptions").unwrap_or(&Value::Null));
        let mut stored = shared.lock().await;
        let options = if options.is_empty() {
            options
        } else {
            keep_modes(options, &stored)
        };
        if options.is_empty() {
            // Agents may answer without the full list; keep ours and record the new value.
            for option in stored.iter_mut().filter(|option| option.id == config_id) {
                option.current_value = value.to_string();
            }
        } else {
            *stored = options;
        }
        Ok(stored.clone())
    }

    pub async fn approve(&self, tool_call_id: &str, decision: ApprovalDecision) -> Result<()> {
        self.approval_bridge.respond(tool_call_id, decision).await
    }

    /// The last `tail` bytes of a command an agent ran; `None` once Pragma forgot it.
    pub fn terminal_snapshot(&self, terminal_id: &str, tail: usize) -> Option<ChatTerminal> {
        self.terminals.chat_snapshot(terminal_id, tail)
    }

    /// Stops a command an agent ran.
    pub async fn stop_terminal(&self, terminal_id: &str) -> Result<()> {
        self.terminals.stop(terminal_id).await
    }

    /// The configured servers the session may use; `None` allows all of them.
    async fn load_mcp_servers(&self, allowed: Option<&[String]>) -> Vec<super::types::McpServer> {
        use crate::modules::mcp::{oauth, secrets, McpServerConfig};

        let servers = self
            .app_handle
            .state::<crate::modules::mcp::McpManager>()
            .list_servers()
            .await;
        let mut configs = Vec::new();
        for state in servers {
            let config = state.config;
            if allowed.is_some_and(|ids| !ids.contains(&config.id)) {
                continue;
            }
            // A server whose secrets are missing from the keychain cannot start.
            let (Ok(env), Ok(mut headers)) = (
                secrets::resolve_env(&config),
                secrets::resolve_headers(&config),
            ) else {
                continue;
            };
            if let Ok(Some(token)) = oauth::access_token(&config.id).await {
                headers.insert("Authorization".to_string(), format!("Bearer {token}"));
            }
            configs.push(McpServerConfig {
                env,
                headers,
                ..config
            });
        }

        configs_to_acp_servers(configs)
    }
}

/// Keeps a session's config options current and tells the UI when the agent changes them.
struct ConfigOptionsSink {
    app_handle: AppHandle,
    chat_session_id: String,
    options: SharedConfigOptions,
}

impl ConfigOptionsSink {
    async fn replace(&self, raw: &Value) {
        let mut stored = self.options.lock().await;
        let options = keep_modes(parse_config_options(raw), &stored);
        *stored = options.clone();
        drop(stored);
        self.emit(options);
    }

    /// The agent switched its session mode, e.g. after leaving plan mode.
    async fn set_mode(&self, mode_id: &str) {
        let mut stored = self.options.lock().await;
        let Some(option) = stored.iter_mut().find(|option| option.id == MODE_OPTION_ID) else {
            return;
        };
        option.current_value = mode_id.to_string();
        let options = stored.clone();
        drop(stored);
        self.emit(options);
    }

    fn emit(&self, options: Vec<SessionConfigOption>) {
        let _ = self.app_handle.emit(
            CONFIG_OPTIONS_EVENT,
            ConfigOptionsEvent {
                chat_session_id: self.chat_session_id.clone(),
                options,
            },
        );
    }
}

/// The process environment with `path_var` as its only PATH, since Windows spells the inherited one `Path`.
fn process_env_with_path(path_var: &str) -> HashMap<String, String> {
    let mut env: HashMap<String, String> = std::env::vars()
        .filter(|(key, _)| !key.eq_ignore_ascii_case("PATH"))
        .collect();
    env.insert("PATH".to_string(), path_var.to_string());
    env
}

fn spawn_notification_handler(
    chunk_tx: Arc<Mutex<Option<mpsc::Sender<StreamChunk>>>>,
    acp_session_id: String,
    mut notifications: mpsc::UnboundedReceiver<Notification>,
    config_sink: ConfigOptionsSink,
    info_sink: SessionInfoSink,
    mut tool_terminals: ToolCallTerminals,
) -> JoinHandle<()> {
    tokio::spawn(async move {
        let mut subagents = Subagents::new(&acp_session_id);
        while let Some(notification) = notifications.recv().await {
            if notification.method != "session/update" {
                continue;
            }

            let Some(params) = notification.params else {
                continue;
            };
            let update = match serde_json::from_value::<SessionUpdate>(params.clone()) {
                Ok(u) => u,
                Err(_e) => {
                    continue;
                }
            };

            let mut detail = match subagents.route(update) {
                Routed::Own(detail) => detail,
                Routed::Subagent(chunk) => {
                    if let Some(tx) = chunk_tx.lock().await.as_ref() {
                        let _ = tx.send(chunk).await;
                    }
                    continue;
                }
                Routed::Dropped => continue,
            };

            if let SessionUpdateDetail::ConfigOptionUpdate { config_options } = &detail {
                config_sink.replace(config_options).await;
                continue;
            }
            if let SessionUpdateDetail::CurrentModeUpdate { current_mode_id } = &detail {
                config_sink.set_mode(current_mode_id).await;
                continue;
            }
            match &detail {
                SessionUpdateDetail::AvailableCommandsUpdate { available_commands } => {
                    info_sink.set_commands(available_commands).await;
                    continue;
                }
                SessionUpdateDetail::Plan { entries } => {
                    info_sink.set_plan(entries).await;
                    continue;
                }
                _ => {}
            }

            tool_terminals.apply(&mut detail);
            let chunk = session_update_to_chunk(detail);
            if let Some(tx) = chunk_tx.lock().await.as_ref() {
                let _ = tx.send(chunk).await;
            }
        }
    })
}

pub(super) fn session_update_to_chunk(payload: SessionUpdateDetail) -> StreamChunk {
    match payload {
        SessionUpdateDetail::AgentMessageChunk { content } => StreamChunk {
            text: Some(extract_text(content)),
            ..StreamChunk::default()
        },
        SessionUpdateDetail::AgentThoughtChunk { content } => StreamChunk {
            reasoning: Some(extract_text(content)),
            ..StreamChunk::default()
        },
        SessionUpdateDetail::ToolCall {
            tool_call_id,
            title,
            status,
            meta,
            locations,
            raw_input,
            content,
            ..
        } => tool_call_chunk(ToolCallReport {
            id: tool_call_id,
            title: Some(title),
            status,
            meta,
            locations,
            raw_input,
            raw_output: None,
            content,
        }),
        SessionUpdateDetail::ToolCallUpdate {
            tool_call_id,
            title,
            status,
            meta,
            locations,
            raw_input,
            content,
            raw_output,
            ..
        } => tool_call_chunk(ToolCallReport {
            id: tool_call_id,
            title,
            status,
            meta,
            locations,
            raw_input,
            raw_output,
            content,
        }),
        SessionUpdateDetail::UsageUpdate { used, size } => StreamChunk {
            usage: context_usage(used, size),
            ..StreamChunk::default()
        },
        SessionUpdateDetail::TurnEnded { .. } => StreamChunk {
            done: true,
            ..StreamChunk::default()
        },
        SessionUpdateDetail::Error { message } => StreamChunk {
            error: Some(message),
            done: true,
            ..StreamChunk::default()
        },
        SessionUpdateDetail::ConfigOptionUpdate { .. }
        | SessionUpdateDetail::CurrentModeUpdate { .. }
        | SessionUpdateDetail::AvailableCommandsUpdate { .. }
        | SessionUpdateDetail::Plan { .. }
        | SessionUpdateDetail::UserMessageChunk { .. }
        | SessionUpdateDetail::SubagentUpdate { .. }
        | SessionUpdateDetail::SessionMessage { .. }
        | SessionUpdateDetail::Other => StreamChunk::default(),
    }
}

pub(super) fn extract_text(block: ContentBlock) -> String {
    match block {
        ContentBlock::Text { text } => text,
        ContentBlock::Image { .. } => String::new(),
        ContentBlock::Resource { content, .. } => content,
        ContentBlock::ResourceLink { .. } => String::new(),
        ContentBlock::Other => String::new(),
    }
}

/// What the requests of one chat's agent reach.
struct ReverseContext {
    approval_bridge: ApprovalBridge,
    terminals: Arc<AcpTerminals>,
    cwd: String,
    chat_session_id: String,
    acp_session_id: String,
}

impl ReverseContext {
    async fn handle(&self, method: &str, params: Option<Value>) -> Result<Value> {
        match method {
            "fs/read_text_file" | "fs/write_text_file" => {
                handle_fs_request(method, params, &self.cwd)
            }
            "session/request_permission" => {
                self.approval_bridge
                    .request_permission(params, &self.chat_session_id)
                    .await
            }
            "tools/call" => handle_tool_call(params, &self.cwd).await,
            method if is_terminal_method(method) => {
                self.terminals
                    .handle(
                        method,
                        params,
                        TerminalScope {
                            chat_session_id: &self.chat_session_id,
                            acp_session_id: &self.acp_session_id,
                            cwd: &self.cwd,
                        },
                    )
                    .await
            }
            _ => Err(AcpError::Protocol(format!(
                "unsupported reverse-RPC method: {method}"
            ))),
        }
    }
}

/// Answers each request on its own task, so a command the agent waits for blocks nothing else.
fn spawn_reverse_rpc_handler(
    context: ReverseContext,
    mut reverse_requests: mpsc::Receiver<ReverseRpcRequest>,
) -> JoinHandle<()> {
    let context = Arc::new(context);
    tokio::spawn(async move {
        while let Some(req) = reverse_requests.recv().await {
            let context = Arc::clone(&context);
            tokio::spawn(async move {
                let result = context.handle(&req.method, req.params).await;
                let _ = req.response_tx.send(result);
            });
        }
    })
}

#[derive(Debug, Clone)]
pub struct AcpSessionHandle {
    pub acp_session_id: String,
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn process_env_with_path_has_a_single_path_entry() {
        let env = process_env_with_path("enriched");

        let paths: Vec<_> = env
            .iter()
            .filter(|(key, _)| key.eq_ignore_ascii_case("PATH"))
            .collect();
        assert_eq!(paths.len(), 1);
        assert_eq!(env.get("PATH").map(String::as_str), Some("enriched"));
    }

    fn chunk(update: Value) -> StreamChunk {
        session_update_to_chunk(serde_json::from_value(update).unwrap())
    }

    fn is_empty(chunk: &StreamChunk) -> bool {
        chunk.text.is_none()
            && chunk.error.is_none()
            && !chunk.done
            && chunk.reasoning.is_none()
            && chunk.tool_calls.is_none()
            && chunk.tool_results.is_none()
            && chunk.usage.is_none()
            && chunk.tool_details.is_none()
    }

    #[test]
    fn usage_updates_report_the_context_fill() {
        let update =
            chunk(json!({ "sessionUpdate": "usage_update", "used": 64000, "size": 200000 }));

        let usage = update.usage.expect("usage");
        assert_eq!(usage.context_used, Some(64000));
        assert_eq!(usage.context_size, Some(200000));
        assert!(!update.done);
    }

    #[test]
    fn message_and_thought_chunks_stream_text() {
        let message = chunk(json!({
            "sessionUpdate": "agent_message_chunk",
            "content": { "type": "text", "text": "hello" }
        }));
        let thought = chunk(json!({
            "sessionUpdate": "agent_thought_chunk",
            "content": { "type": "text", "text": "thinking" }
        }));

        assert_eq!(message.text.as_deref(), Some("hello"));
        assert!(!message.done);
        assert_eq!(thought.reasoning.as_deref(), Some("thinking"));
        assert!(thought.text.is_none());
    }

    #[test]
    fn non_text_content_becomes_empty_text() {
        let image = chunk(json!({
            "sessionUpdate": "agent_message_chunk",
            "content": { "type": "image", "data": "AAAA", "mime_type": "image/png" }
        }));
        let resource = chunk(json!({
            "sessionUpdate": "agent_message_chunk",
            "content": { "type": "resource", "uri": "file:///a", "content": "body" }
        }));

        assert_eq!(image.text.as_deref(), Some(""));
        assert_eq!(resource.text.as_deref(), Some("body"));
    }

    #[test]
    fn tool_calls_carry_raw_input_or_first_text_content() {
        let with_input = chunk(json!({
            "sessionUpdate": "tool_call",
            "toolCallId": "call-1",
            "title": "Read file",
            "rawInput": { "path": "src/main.rs" }
        }));
        let with_content = chunk(json!({
            "sessionUpdate": "tool_call",
            "toolCallId": "call-2",
            "title": "Run",
            "content": [
                { "type": "diff", "path": "a.rs" },
                { "type": "content", "content": { "type": "text", "text": "ls -la" } }
            ]
        }));

        let call = &with_input.tool_calls.unwrap()[0];
        assert_eq!(call.id, "call-1");
        assert_eq!(call.function.name, "Read file");
        assert_eq!(call.function.arguments, r#"{"path":"src/main.rs"}"#);
        assert_eq!(
            with_content.tool_calls.unwrap()[0].function.arguments,
            "ls -la"
        );
    }

    #[test]
    fn finished_tool_call_updates_become_results() {
        let completed = chunk(json!({
            "sessionUpdate": "tool_call_update",
            "toolCallId": "call-1",
            "status": "completed",
            "rawOutput": "done"
        }));
        let failed = chunk(json!({
            "sessionUpdate": "tool_call_update",
            "toolCallId": "call-2",
            "status": "failed",
            "content": [{ "type": "content", "content": { "type": "text", "text": "boom" } }]
        }));

        let result = &completed.tool_results.unwrap()[0];
        assert_eq!(result.tool_call_id, "call-1");
        assert_eq!(result.output, "done");
        assert!(!result.is_error);
        let result = &failed.tool_results.unwrap()[0];
        assert_eq!(result.output, "boom");
        assert!(result.is_error);
    }

    #[test]
    fn updates_with_the_complete_input_refine_the_tool_call() {
        let refined = chunk(json!({
            "sessionUpdate": "tool_call_update",
            "toolCallId": "call-1",
            "title": "git status",
            "_meta": { "claudeCode": { "toolName": "Bash" } },
            "rawInput": { "command": "git status" }
        }));
        let status_only = chunk(json!({
            "sessionUpdate": "tool_call_update",
            "toolCallId": "call-1",
            "status": "in_progress"
        }));

        let call = &refined.tool_calls.as_ref().unwrap()[0];
        assert_eq!(call.id, "call-1");
        assert_eq!(call.function.name, "Bash");
        assert_eq!(call.function.arguments, r#"{"command":"git status"}"#);
        assert_eq!(
            refined.tool_details.unwrap()[0].title.as_deref(),
            Some("git status")
        );
        assert!(is_empty(&status_only));
    }

    #[test]
    fn turn_end_and_errors_finish_the_stream() {
        let ended = chunk(json!({ "sessionUpdate": "turn_ended", "stop_reason": "end_turn" }));
        let error = chunk(json!({ "sessionUpdate": "error", "message": "rate limited" }));

        assert!(ended.done);
        assert!(ended.error.is_none());
        assert!(error.done);
        assert_eq!(error.error.as_deref(), Some("rate limited"));
    }

    #[test]
    fn unknown_and_config_updates_produce_empty_chunks() {
        let unknown = chunk(json!({ "sessionUpdate": "session_info_update", "title": "x" }));
        let config = chunk(json!({ "sessionUpdate": "config_option_update", "configOptions": [] }));
        let plan = chunk(json!({ "sessionUpdate": "plan", "entries": [] }));
        let commands =
            chunk(json!({ "sessionUpdate": "available_commands_update", "availableCommands": [] }));

        assert!(is_empty(&unknown));
        assert!(is_empty(&config));
        assert!(is_empty(&plan));
        assert!(is_empty(&commands));
    }
}
