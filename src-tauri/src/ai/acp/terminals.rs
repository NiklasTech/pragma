//! The `terminal/*` methods of ACP: commands an agent runs through Pragma, which the chat shows
//! live and the user can stop.

use std::collections::HashMap;
use std::path::Path;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::io::{AsyncRead, AsyncReadExt};
use tokio::sync::watch;

use super::error::{AcpError, Result};
use crate::ai::cli::enriched_path;
use crate::modules::process_end::end_groups;
use crate::modules::pty_utf8::Utf8StreamDecoder;
use crate::platform::new_tokio_command_on_path;

pub const TERMINAL_EVENT: &str = "acp_terminal_output";

pub(super) const DEFAULT_OUTPUT_LIMIT: usize = 1024 * 1024;
const MAX_OUTPUT_LIMIT: usize = 4 * 1024 * 1024;
const MAX_RUNNING_PER_CHAT: usize = 16;
/// Finished terminals a chat keeps for its tool rows; older ones are forgotten.
const MAX_KEPT_PER_CHAT: usize = 200;
const MAX_ARGS: usize = 1024;
const MAX_ENV_VARS: usize = 256;
const MAX_TERMINAL_ID_LEN: usize = 64;
const FLUSH_INTERVAL: Duration = Duration::from_millis(80);
/// How long output may still arrive after the command ended, from a process it left running.
const OUTPUT_DRAIN_TIMEOUT: Duration = Duration::from_millis(250);
const READ_BUFFER_SIZE: usize = 8 * 1024;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExitStatus {
    pub exit_code: Option<u32>,
    pub signal: Option<String>,
}

/// A terminal has new output, or its command ended; the chat then asks for the output.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalEvent {
    pub terminal_id: String,
    pub exit_status: Option<ExitStatus>,
}

/// All output a terminal kept, the answer to `terminal/output` and to the chat.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalSnapshot {
    pub output: String,
    pub truncated: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exit_status: Option<ExitStatus>,
}

pub type EmitTerminalEvent = Arc<dyn Fn(TerminalEvent) + Send + Sync>;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct EnvVariable {
    name: String,
    value: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateRequest {
    session_id: String,
    command: String,
    #[serde(default)]
    args: Vec<String>,
    #[serde(default)]
    env: Vec<EnvVariable>,
    #[serde(default)]
    cwd: Option<String>,
    #[serde(default)]
    output_byte_limit: Option<u64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TerminalRequest {
    session_id: String,
    terminal_id: String,
}

/// Output kept up to a byte limit; beyond it the oldest output goes first.
pub(super) struct Output {
    pub(super) text: String,
    pub(super) truncated: bool,
    limit: usize,
    /// Whether output came since the chat was last told.
    changed: bool,
}

/// Drops the start of `text` so that at most `limit` bytes stay, cut at a character boundary.
pub(super) fn keep_tail(text: &mut String, limit: usize) -> bool {
    if text.len() <= limit {
        return false;
    }
    let mut cut = text.len() - limit;
    while !text.is_char_boundary(cut) {
        cut += 1;
    }
    text.drain(..cut);
    true
}

impl Output {
    pub(super) fn new(limit: usize) -> Self {
        Self {
            text: String::new(),
            truncated: false,
            limit,
            changed: false,
        }
    }

    pub(super) fn push(&mut self, chunk: &str) {
        self.text.push_str(chunk);
        self.changed = true;
        if keep_tail(&mut self.text, self.limit) {
            self.truncated = true;
        }
    }
}

pub(super) struct Terminal {
    pub(super) chat_session_id: String,
    pub(super) acp_session_id: String,
    pub(super) order: u64,
    /// Whether Pragma runs the command; an agent that runs it itself only reports its output.
    pub(super) owned: bool,
    /// The command's process group on Unix, its process on Windows.
    pub(super) group: Option<u32>,
    pub(super) output: Mutex<Output>,
    pub(super) exit: watch::Sender<Option<ExitStatus>>,
    /// Released by the agent: its methods no longer reach it, the chat still shows it.
    pub(super) released: AtomicBool,
}

impl Terminal {
    pub(super) fn exit_status(&self) -> Option<ExitStatus> {
        self.exit.borrow().clone()
    }

    /// The output kept, or its last `tail` bytes.
    pub(super) fn snapshot(&self, tail: Option<usize>) -> TerminalSnapshot {
        let output = self.output.lock().unwrap_or_else(|e| e.into_inner());
        let mut text = output.text.clone();
        let cut = tail.is_some_and(|tail| keep_tail(&mut text, tail));
        TerminalSnapshot {
            output: text,
            truncated: output.truncated || cut,
            exit_status: self.exit_status(),
        }
    }

    pub(super) fn is_running(&self) -> bool {
        self.exit.borrow().is_none()
    }

    /// Ends the command's group, also processes the command left running after it ended.
    async fn end(&self) {
        if let Some(group) = self.group {
            let _ = tokio::task::spawn_blocking(move || end_groups(&[group])).await;
        }
    }
}

/// The terminals of every chat's agent, by terminal id.
pub struct AcpTerminals {
    pub(super) terminals: Mutex<HashMap<String, Arc<Terminal>>>,
    /// Pragma's ids of the terminals agents run themselves, by chat and the agent's id.
    pub(super) reported: Mutex<HashMap<(String, String), String>>,
    pub(super) next_order: AtomicU64,
    pub(super) emit: EmitTerminalEvent,
}

/// What a reverse request of one chat's agent needs to reach its terminals.
pub struct TerminalScope<'a> {
    pub chat_session_id: &'a str,
    pub acp_session_id: &'a str,
    pub cwd: &'a str,
}

pub fn is_terminal_method(method: &str) -> bool {
    method.starts_with("terminal/")
}

fn parse<T: for<'de> Deserialize<'de>>(params: Option<Value>) -> Result<T> {
    serde_json::from_value(params.unwrap_or(Value::Null))
        .map_err(|e| AcpError::Protocol(format!("invalid terminal request: {e}")))
}

fn has_nul(text: &str) -> bool {
    text.contains('\0')
}

fn validate_create(req: &CreateRequest, default_cwd: &str) -> Result<String> {
    if req.command.trim().is_empty() || has_nul(&req.command) {
        return Err(AcpError::Protocol("terminal command is empty".to_string()));
    }
    if req.args.len() > MAX_ARGS || req.args.iter().any(|arg| has_nul(arg)) {
        return Err(AcpError::Protocol("invalid terminal arguments".to_string()));
    }
    if req.env.len() > MAX_ENV_VARS {
        return Err(AcpError::Protocol(
            "too many terminal environment variables".to_string(),
        ));
    }
    for var in &req.env {
        if var.name.is_empty()
            || var.name.contains('=')
            || has_nul(&var.name)
            || has_nul(&var.value)
        {
            return Err(AcpError::Protocol(format!(
                "invalid environment variable {:?}",
                var.name
            )));
        }
    }
    let cwd = req.cwd.as_deref().unwrap_or(default_cwd);
    let path = Path::new(cwd);
    if !path.is_absolute() || !path.is_dir() {
        return Err(AcpError::InvalidPath(format!(
            "terminal folder {cwd} is not an existing absolute folder"
        )));
    }
    Ok(cwd.to_string())
}

/// The command and its arguments as one process; a command without arguments may be a shell line.
fn build_command(req: &CreateRequest, path_var: &str) -> tokio::process::Command {
    let mut cmd = if req.args.is_empty() {
        shell_command(&req.command)
    } else {
        let mut cmd = new_tokio_command_on_path(&req.command, path_var);
        cmd.args(&req.args);
        cmd
    };
    cmd.env("PATH", path_var);
    for var in &req.env {
        cmd.env(&var.name, &var.value);
    }
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    // The command and everything it starts end together, as one group.
    #[cfg(unix)]
    cmd.process_group(0);
    cmd
}

#[cfg(unix)]
fn shell_command(line: &str) -> tokio::process::Command {
    let mut cmd = crate::platform::new_tokio_command("/bin/sh");
    cmd.arg("-c").arg(line);
    cmd
}

#[cfg(windows)]
fn shell_command(line: &str) -> tokio::process::Command {
    let mut cmd = crate::platform::new_tokio_command("cmd");
    cmd.arg("/C").raw_arg(line);
    cmd
}

#[cfg(unix)]
fn exit_status(status: std::process::ExitStatus) -> ExitStatus {
    use std::os::unix::process::ExitStatusExt;
    ExitStatus {
        exit_code: status.code().and_then(|code| u32::try_from(code).ok()),
        signal: status.signal().map(signal_name),
    }
}

#[cfg(windows)]
fn exit_status(status: std::process::ExitStatus) -> ExitStatus {
    ExitStatus {
        exit_code: status.code().map(|code| code as u32),
        signal: None,
    }
}

#[cfg(unix)]
fn signal_name(signal: i32) -> String {
    match signal {
        libc::SIGHUP => "SIGHUP".to_string(),
        libc::SIGINT => "SIGINT".to_string(),
        libc::SIGKILL => "SIGKILL".to_string(),
        libc::SIGTERM => "SIGTERM".to_string(),
        libc::SIGSEGV => "SIGSEGV".to_string(),
        libc::SIGPIPE => "SIGPIPE".to_string(),
        other => other.to_string(),
    }
}

fn spawn_reader<R>(reader: R, terminal: Arc<Terminal>) -> tokio::task::JoinHandle<()>
where
    R: AsyncRead + Unpin + Send + 'static,
{
    tokio::spawn(async move {
        let mut reader = reader;
        let mut decoder = Utf8StreamDecoder::default();
        let mut buf = vec![0u8; READ_BUFFER_SIZE];
        let push = |text: String| {
            if !text.is_empty() {
                terminal
                    .output
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .push(&text);
            }
        };
        loop {
            match reader.read(&mut buf).await {
                Ok(0) | Err(_) => break,
                Ok(n) => push(decoder.decode(&buf[..n])),
            }
        }
        push(decoder.finish());
    })
}

fn take_changed(terminal: &Terminal) -> bool {
    std::mem::take(
        &mut terminal
            .output
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .changed,
    )
}

impl AcpTerminals {
    pub fn new(emit: EmitTerminalEvent) -> Self {
        Self {
            terminals: Mutex::new(HashMap::new()),
            reported: Mutex::new(HashMap::new()),
            next_order: AtomicU64::new(0),
            emit,
        }
    }

    /// Runs a `terminal/*` request of a chat's agent.
    pub async fn handle(
        &self,
        method: &str,
        params: Option<Value>,
        scope: TerminalScope<'_>,
    ) -> Result<Value> {
        if method == "terminal/create" {
            let req: CreateRequest = parse(params)?;
            self.check_session(&req.session_id, &scope)?;
            let terminal_id = self.create(req, &scope)?;
            return Ok(serde_json::json!({ "terminalId": terminal_id }));
        }
        let req: TerminalRequest = parse(params)?;
        self.check_session(&req.session_id, &scope)?;
        let terminal = self.agent_terminal(&req.terminal_id, &scope)?;
        match method {
            "terminal/output" => Ok(serde_json::to_value(terminal.snapshot(None))?),
            "terminal/wait_for_exit" => {
                let mut exit = terminal.exit.subscribe();
                let status = exit
                    .wait_for(Option::is_some)
                    .await
                    .map_err(|_| AcpError::Protocol("the terminal ended unexpectedly".to_string()))?
                    .clone();
                Ok(serde_json::to_value(status)?)
            }
            "terminal/kill" => {
                terminal.end().await;
                Ok(serde_json::json!({}))
            }
            "terminal/release" => {
                terminal.released.store(true, Ordering::SeqCst);
                terminal.end().await;
                Ok(serde_json::json!({}))
            }
            other => Err(AcpError::Protocol(format!(
                "unsupported terminal method: {other}"
            ))),
        }
    }

    fn check_session(&self, session_id: &str, scope: &TerminalScope<'_>) -> Result<()> {
        if session_id != scope.acp_session_id {
            return Err(AcpError::Protocol(format!("unknown session {session_id}")));
        }
        Ok(())
    }

    fn agent_terminal(
        &self,
        terminal_id: &str,
        scope: &TerminalScope<'_>,
    ) -> Result<Arc<Terminal>> {
        self.get(terminal_id)
            .filter(|terminal| {
                terminal.chat_session_id == scope.chat_session_id
                    && terminal.acp_session_id == scope.acp_session_id
                    && !terminal.released.load(Ordering::SeqCst)
            })
            .ok_or_else(|| AcpError::Protocol(format!("unknown terminal {terminal_id}")))
    }

    pub(super) fn get(&self, terminal_id: &str) -> Option<Arc<Terminal>> {
        self.terminals
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(terminal_id)
            .cloned()
    }

    fn create(&self, req: CreateRequest, scope: &TerminalScope<'_>) -> Result<String> {
        let cwd = validate_create(&req, scope.cwd)?;
        let running = self
            .terminals
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .values()
            .filter(|terminal| {
                terminal.chat_session_id == scope.chat_session_id && terminal.is_running()
            })
            .count();
        if running >= MAX_RUNNING_PER_CHAT {
            return Err(AcpError::Protocol(format!(
                "at most {MAX_RUNNING_PER_CHAT} commands may run at once"
            )));
        }

        let limit = req
            .output_byte_limit
            .and_then(|limit| usize::try_from(limit).ok())
            .unwrap_or(DEFAULT_OUTPUT_LIMIT)
            .min(MAX_OUTPUT_LIMIT);
        let mut cmd = build_command(&req, &enriched_path());
        cmd.current_dir(&cwd);
        let mut child = cmd
            .spawn()
            .map_err(|e| AcpError::Spawn(format!("{}: {e}", req.command)))?;
        let stdout = child.stdout.take().ok_or(AcpError::MissingStdio)?;
        let stderr = child.stderr.take().ok_or(AcpError::MissingStdio)?;

        let terminal_id = format!("term-{}", uuid::Uuid::new_v4());
        let terminal = Arc::new(Terminal {
            chat_session_id: scope.chat_session_id.to_string(),
            acp_session_id: scope.acp_session_id.to_string(),
            order: self.next_order.fetch_add(1, Ordering::SeqCst),
            owned: true,
            group: child.id(),
            output: Mutex::new(Output::new(limit)),
            exit: watch::channel(None).0,
            released: AtomicBool::new(false),
        });
        self.insert(terminal_id.clone(), Arc::clone(&terminal));

        let readers = [
            spawn_reader(stdout, Arc::clone(&terminal)),
            spawn_reader(stderr, Arc::clone(&terminal)),
        ];
        let emit = Arc::clone(&self.emit);
        let flush_terminal = Arc::clone(&terminal);
        let flush_id = terminal_id.clone();
        tokio::spawn(async move {
            let readers_done = async {
                for reader in readers {
                    let _ = reader.await;
                }
            };
            tokio::pin!(readers_done);
            let mut finished = false;
            let mut waiting = std::pin::pin!(child.wait());
            let mut exit_sent = false;
            let mut ticker = tokio::time::interval(FLUSH_INTERVAL);
            loop {
                tokio::select! {
                    status = &mut waiting, if !exit_sent => {
                        let status = status.map(exit_status).unwrap_or(ExitStatus {
                            exit_code: None,
                            signal: None,
                        });
                        if !finished
                            && tokio::time::timeout(OUTPUT_DRAIN_TIMEOUT, &mut readers_done)
                                .await
                                .is_ok()
                        {
                            finished = true;
                        }
                        take_changed(&flush_terminal);
                        flush_terminal.exit.send_replace(Some(status.clone()));
                        emit(TerminalEvent {
                            terminal_id: flush_id.clone(),
                            exit_status: Some(status),
                        });
                        exit_sent = true;
                    }
                    _ = &mut readers_done, if !finished => {
                        finished = true;
                    }
                    _ = ticker.tick() => {}
                }
                if take_changed(&flush_terminal) {
                    emit(TerminalEvent {
                        terminal_id: flush_id.clone(),
                        exit_status: None,
                    });
                }
                if exit_sent && finished {
                    break;
                }
            }
        });

        Ok(terminal_id)
    }

    /// Adds a terminal and forgets the oldest finished ones beyond what a chat keeps.
    pub(super) fn insert(&self, terminal_id: String, terminal: Arc<Terminal>) {
        let mut terminals = self.terminals.lock().unwrap_or_else(|e| e.into_inner());
        let chat = terminal.chat_session_id.clone();
        terminals.insert(terminal_id, terminal);
        let mut finished: Vec<(u64, String)> = terminals
            .iter()
            .filter(|(_, terminal)| terminal.chat_session_id == chat && !terminal.is_running())
            .map(|(id, terminal)| (terminal.order, id.clone()))
            .collect();
        if finished.len() > MAX_KEPT_PER_CHAT {
            finished.sort_unstable();
            let overflow = finished.len() - MAX_KEPT_PER_CHAT;
            for (_, id) in finished.into_iter().take(overflow) {
                terminals.remove(&id);
            }
        }
    }

    /// Stops a command for the user; the agent sees it end like after `terminal/kill`.
    pub async fn stop(&self, terminal_id: &str) -> Result<()> {
        let terminal = self
            .get(terminal_id)
            .ok_or_else(|| AcpError::Protocol(format!("unknown terminal {terminal_id}")))?;
        terminal.end().await;
        Ok(())
    }

    /// Ends and forgets the terminals of a chat whose agent stopped.
    pub fn release_chat(&self, chat_session_id: &str) {
        let removed: Vec<Arc<Terminal>> = {
            let mut terminals = self.terminals.lock().unwrap_or_else(|e| e.into_inner());
            let ids: Vec<String> = terminals
                .iter()
                .filter(|(_, terminal)| terminal.chat_session_id == chat_session_id)
                .map(|(id, _)| id.clone())
                .collect();
            ids.iter().filter_map(|id| terminals.remove(id)).collect()
        };
        self.reported
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .retain(|(chat, _), _| chat != chat_session_id);
        let groups: Vec<u32> = removed
            .iter()
            .filter_map(|terminal| terminal.group)
            .collect();
        if !groups.is_empty() {
            tokio::task::spawn_blocking(move || end_groups(&groups));
        }
    }

    /// Forgets every terminal and returns the process groups of their commands.
    pub fn take_groups(&self) -> Vec<u32> {
        self.terminals
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .drain()
            .filter_map(|(_, terminal)| terminal.group)
            .collect()
    }
}

/// A terminal id as Pragma hands them out.
pub fn is_terminal_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= MAX_TERMINAL_ID_LEN
        && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use serde_json::json;

    const CHAT: &str = "chat-1";
    const SESSION: &str = "session-1";

    fn terminals() -> (AcpTerminals, Arc<Mutex<Vec<TerminalEvent>>>) {
        let events = Arc::new(Mutex::new(Vec::new()));
        let sink = Arc::clone(&events);
        let terminals = AcpTerminals::new(Arc::new(move |event| {
            sink.lock().unwrap().push(event);
        }));
        (terminals, events)
    }

    fn cwd() -> String {
        std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .to_string_lossy()
            .into_owned()
    }

    async fn call(terminals: &AcpTerminals, method: &str, params: Value) -> Result<Value> {
        let cwd = cwd();
        terminals
            .handle(
                method,
                Some(params),
                TerminalScope {
                    chat_session_id: CHAT,
                    acp_session_id: SESSION,
                    cwd: &cwd,
                },
            )
            .await
    }

    async fn create(terminals: &AcpTerminals, params: Value) -> String {
        let response = call(terminals, "terminal/create", params).await.unwrap();
        response["terminalId"].as_str().unwrap().to_string()
    }

    fn on(terminal_id: &str) -> Value {
        json!({ "sessionId": SESSION, "terminalId": terminal_id })
    }

    #[tokio::test]
    async fn a_command_runs_and_reports_its_output_and_exit() {
        let (terminals, events) = terminals();
        let id = create(
            &terminals,
            json!({
                "sessionId": SESSION,
                "command": "/bin/sh",
                "args": ["-c", "echo out; echo err >&2; echo \"$GREETING\"; exit 3"],
                "env": [{ "name": "GREETING", "value": "hello" }]
            }),
        )
        .await;

        let exit = call(&terminals, "terminal/wait_for_exit", on(&id))
            .await
            .unwrap();
        let output = call(&terminals, "terminal/output", on(&id)).await.unwrap();

        assert_eq!(exit, json!({ "exitCode": 3, "signal": null }));
        let text = output["output"].as_str().unwrap();
        assert!(text.contains("out\n") && text.contains("err\n") && text.contains("hello\n"));
        assert_eq!(output["truncated"], json!(false));
        assert_eq!(output["exitStatus"]["exitCode"], json!(3));

        tokio::time::sleep(FLUSH_INTERVAL * 3).await;
        let events = events.lock().unwrap();
        let exits: Vec<_> = events
            .iter()
            .filter_map(|event| event.exit_status.clone())
            .collect();
        assert_eq!(exits.len(), 1);
        assert_eq!(exits[0].exit_code, Some(3));
        assert!(events.iter().all(|event| event.terminal_id == id));
        let tail = terminals.chat_snapshot(&id, 6).unwrap().snapshot;
        assert_eq!(tail.output.len(), 6);
        assert!(text.ends_with(&tail.output));
        assert!(tail.truncated);
    }

    #[tokio::test]
    async fn a_command_without_arguments_runs_as_a_shell_line() {
        let (terminals, _) = terminals();
        let id = create(
            &terminals,
            json!({ "sessionId": SESSION, "command": "printf 'a b' | tr ' ' '-'" }),
        )
        .await;

        call(&terminals, "terminal/wait_for_exit", on(&id))
            .await
            .unwrap();
        let output = call(&terminals, "terminal/output", on(&id)).await.unwrap();

        assert_eq!(output["output"], json!("a-b"));
    }

    #[tokio::test]
    async fn a_process_left_running_does_not_hold_up_the_exit() {
        let (terminals, _) = terminals();
        let id = create(
            &terminals,
            json!({ "sessionId": SESSION, "command": "sleep 30 & echo started" }),
        )
        .await;

        let exit = tokio::time::timeout(
            Duration::from_secs(5),
            call(&terminals, "terminal/wait_for_exit", on(&id)),
        )
        .await
        .expect("the exit is reported while the left process runs")
        .unwrap();

        assert_eq!(exit["exitCode"], json!(0));
        terminals.release_chat(CHAT);
    }

    #[tokio::test]
    async fn kill_ends_a_running_command_and_keeps_the_terminal() {
        let (terminals, _) = terminals();
        let id = create(
            &terminals,
            json!({ "sessionId": SESSION, "command": "sleep", "args": ["30"] }),
        )
        .await;

        let running = call(&terminals, "terminal/output", on(&id)).await.unwrap();
        assert!(running.get("exitStatus").is_none());
        call(&terminals, "terminal/kill", on(&id)).await.unwrap();
        let exit = call(&terminals, "terminal/wait_for_exit", on(&id))
            .await
            .unwrap();

        assert_eq!(exit["exitCode"], Value::Null);
        assert_eq!(exit["signal"], json!("SIGHUP"));
    }

    #[tokio::test]
    async fn the_user_can_stop_a_command_the_agent_waits_for() {
        let (terminals, _) = terminals();
        let terminals = Arc::new(terminals);
        let id = create(
            &terminals,
            json!({ "sessionId": SESSION, "command": "sleep", "args": ["30"] }),
        )
        .await;

        let waiting = {
            let terminals = Arc::clone(&terminals);
            let id = id.clone();
            tokio::spawn(async move { call(&terminals, "terminal/wait_for_exit", on(&id)).await })
        };
        terminals.stop(&id).await.unwrap();

        let exit = waiting.await.unwrap().unwrap();
        assert_eq!(exit["signal"], json!("SIGHUP"));
    }

    #[tokio::test]
    async fn a_released_terminal_stays_visible_to_the_chat_only() {
        let (terminals, _) = terminals();
        let id = create(
            &terminals,
            json!({ "sessionId": SESSION, "command": "echo", "args": ["done"] }),
        )
        .await;
        call(&terminals, "terminal/wait_for_exit", on(&id))
            .await
            .unwrap();

        call(&terminals, "terminal/release", on(&id)).await.unwrap();

        assert!(call(&terminals, "terminal/output", on(&id)).await.is_err());
        assert_eq!(
            terminals.chat_snapshot(&id, 1024).unwrap().snapshot.output,
            "done\n"
        );
        terminals.release_chat(CHAT);
        assert!(terminals.chat_snapshot(&id, 1024).is_none());
    }

    #[tokio::test]
    async fn requests_of_another_session_or_folder_are_refused() {
        let (terminals, _) = terminals();
        let other_session = call(
            &terminals,
            "terminal/create",
            json!({ "sessionId": "other", "command": "echo" }),
        )
        .await;
        let relative = call(
            &terminals,
            "terminal/create",
            json!({ "sessionId": SESSION, "command": "echo", "cwd": "relative" }),
        )
        .await;
        let bad_env = call(
            &terminals,
            "terminal/create",
            json!({ "sessionId": SESSION, "command": "echo", "env": [{ "name": "A=B", "value": "" }] }),
        )
        .await;
        let unknown = call(&terminals, "terminal/output", on("term-missing")).await;

        assert!(other_session.is_err());
        assert!(relative.is_err());
        assert!(bad_env.is_err());
        assert!(unknown.is_err());
    }

    #[test]
    fn output_beyond_the_limit_drops_the_oldest_whole_characters() {
        let mut output = Output::new(3);
        output.push("aé");
        assert!(!output.truncated);
        output.push("bc");

        assert_eq!(output.text, "bc");
        assert!(output.truncated);
    }

    #[test]
    fn terminal_ids_are_plain() {
        assert!(is_terminal_id("term-0b6f2f0e-2f7c-4f43-9a3e-6c1f0a1d2e3f"));
        assert!(!is_terminal_id(""));
        assert!(!is_terminal_id("../etc"));
        assert!(!is_terminal_id(&"a".repeat(MAX_TERMINAL_ID_LEN + 1)));
    }
}
