//! Child sessions an adapter asks for with `startDebugging`. js-debug runs every Node process in
//! one: the first session only starts the program, the child session on a second connection to
//! the same adapter stops at breakpoints. The newest child gets the stepping and inspection
//! requests; breakpoints go to every session.

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use serde_json::Value;
use tauri::{AppHandle, Emitter};
use tokio::sync::{mpsc, oneshot, Mutex};
use tokio::task::JoinHandle;

use crate::modules::dap::breakpoints::to_request_breakpoints;
use crate::modules::dap::client::{DapClient, DapEventMessage};
use crate::modules::dap::exceptions::{self, ExceptionMode};
use crate::modules::dap::types::{
    DapCapabilities, DapEvent, DapInitializeArguments, DapSourceBreakpoint,
};

const INITIALIZED_WAIT_TIMEOUT: Duration = Duration::from_secs(3);
const DISCONNECT_TIMEOUT_MS: u64 = 2_000;

struct ChildSession {
    id: u64,
    client: DapClient,
    capabilities: DapCapabilities,
    exception_filters: Vec<String>,
    event_handle: JoinHandle<()>,
}

/// The child sessions of one debug session and the breakpoints each new one starts with.
pub(super) struct ChildSessions {
    dap_id: &'static str,
    /// The debug session the children belong to; their events carry its id.
    session_id: String,
    next_id: AtomicU64,
    breakpoints: Mutex<BTreeMap<String, Vec<DapSourceBreakpoint>>>,
    exceptions: Mutex<ExceptionMode>,
    children: Mutex<Vec<ChildSession>>,
    /// The child that stopped last; a test runner starts several and any of them may pause.
    stopped: Mutex<Option<u64>>,
}

impl ChildSessions {
    pub(super) fn new(dap_id: &'static str, session_id: String) -> Self {
        Self {
            dap_id,
            session_id,
            next_id: AtomicU64::new(1),
            breakpoints: Mutex::new(BTreeMap::new()),
            exceptions: Mutex::new(ExceptionMode::default()),
            children: Mutex::new(Vec::new()),
            stopped: Mutex::new(None),
        }
    }

    /// Records a file's breakpoints, so child sessions started later get them too.
    pub(super) async fn remember(&self, path: &str, breakpoints: &[DapSourceBreakpoint]) {
        self.breakpoints
            .lock()
            .await
            .insert(path.to_string(), breakpoints.to_vec());
    }

    /// Records where to stop on exceptions, for child sessions started later.
    pub(super) async fn set_exceptions(&self, mode: ExceptionMode) {
        *self.exceptions.lock().await = mode;
    }

    /// Every child session with the exception filters its adapter offers.
    pub(super) async fn exception_targets(&self) -> Vec<(DapClient, Vec<String>)> {
        self.children
            .lock()
            .await
            .iter()
            .map(|child| (child.client.clone(), child.exception_filters.clone()))
            .collect()
    }

    /// The child that stopped last, else the newest: it gets stepping and inspection requests.
    pub(super) async fn active(&self) -> Option<(DapClient, DapCapabilities)> {
        let stopped = *self.stopped.lock().await;
        let children = self.children.lock().await;
        stopped
            .and_then(|id| children.iter().find(|child| child.id == id))
            .or_else(|| children.last())
            .map(|child| (child.client.clone(), child.capabilities))
    }

    pub(super) async fn clients(&self) -> Vec<(DapClient, DapCapabilities)> {
        self.children
            .lock()
            .await
            .iter()
            .map(|child| (child.client.clone(), child.capabilities))
            .collect()
    }

    async fn note_stopped(&self, id: u64) {
        *self.stopped.lock().await = Some(id);
    }

    async fn forget(&self, id: u64) {
        self.children.lock().await.retain(|child| child.id != id);
    }

    /// Disconnects every child session, newest first, and ends its program.
    pub(super) async fn stop_all(&self) {
        let children: Vec<ChildSession> = self.children.lock().await.drain(..).rev().collect();
        for child in children {
            let _ = child
                .client
                .request(
                    "disconnect",
                    Some(serde_json::json!({ "terminateDebuggee": true })),
                    Some(DISCONNECT_TIMEOUT_MS),
                )
                .await;
            child.event_handle.abort();
        }
    }
}

/// Starts a child session on a new connection: initialize, wait for `initialized`, send the
/// breakpoints, then the adapter's own launch or attach request together with
/// `configurationDone`, since js-debug may answer the launch only after it.
/// `on_initialized` runs before the launch, since the program can stop at a breakpoint before
/// the launch is answered.
pub(super) async fn child_handshake<F, Fut>(
    client: &DapClient,
    dap_id: &str,
    breakpoints: &BTreeMap<String, Vec<DapSourceBreakpoint>>,
    exception_mode: ExceptionMode,
    arguments: &Value,
    initialized: oneshot::Receiver<()>,
    on_initialized: F,
) -> Result<(), String>
where
    F: FnOnce(DapCapabilities, Vec<String>) -> Fut,
    Fut: std::future::Future<Output = ()>,
{
    let request = arguments
        .get("request")
        .and_then(Value::as_str)
        .filter(|request| matches!(*request, "launch" | "attach"))
        .ok_or_else(|| "startDebugging needs a launch or attach request".to_string())?;
    let configuration = arguments
        .get("configuration")
        .cloned()
        .ok_or_else(|| "startDebugging needs a configuration".to_string())?;

    let body = client
        .request(
            "initialize",
            Some(
                serde_json::to_value(DapInitializeArguments::new(dap_id))
                    .map_err(|e| e.to_string())?,
            ),
            None,
        )
        .await
        .map_err(|e| e.to_string())?;
    let exception_filters = exceptions::offered_filters(&body);
    let capabilities: DapCapabilities = serde_json::from_value(body).unwrap_or_default();
    on_initialized(capabilities, exception_filters.clone()).await;
    let _ = tokio::time::timeout(INITIALIZED_WAIT_TIMEOUT, initialized).await;

    for (path, file_breakpoints) in breakpoints {
        if file_breakpoints.is_empty() {
            continue;
        }
        client
            .request(
                "setBreakpoints",
                Some(serde_json::json!({
                    "source": { "path": path },
                    "breakpoints": to_request_breakpoints(file_breakpoints, capabilities),
                    "sourceModified": false,
                })),
                None,
            )
            .await
            .map_err(|e| e.to_string())?;
    }
    let _ = exceptions::send(client, &exception_filters, exception_mode).await;

    let (started, _) = tokio::join!(
        client.request(request, Some(configuration), None),
        client.request("configurationDone", None, None)
    );
    started.map_err(|e| e.to_string())?;
    Ok(())
}

/// Opens a child session for every `startDebugging` request of the session and of its children.
pub(super) async fn run_child_sessions(
    app_handle: AppHandle,
    port: u16,
    sessions: Arc<ChildSessions>,
    parent_requests: mpsc::UnboundedReceiver<Value>,
) {
    let (requests_tx, mut requests) = mpsc::unbounded_channel::<Value>();
    let mut pipes = vec![pipe(parent_requests, requests_tx.clone())];

    while let Some(arguments) = requests.recv().await {
        let Ok((client, events)) = DapClient::connect_tcp(port).await else {
            continue;
        };
        let id = sessions.next_id.fetch_add(1, Ordering::SeqCst);
        let (initialized_tx, initialized_rx) = oneshot::channel();
        let event_handle = tokio::spawn(forward_child_events(
            app_handle.clone(),
            Arc::clone(&sessions),
            id,
            events,
            initialized_tx,
        ));
        pipes.push(pipe(client.start_debugging_requests(), requests_tx.clone()));

        let breakpoints = sessions.breakpoints.lock().await.clone();
        let exception_mode = *sessions.exceptions.lock().await;
        let events_abort = event_handle.abort_handle();
        let registered_client = client.clone();
        let registered_sessions = Arc::clone(&sessions);
        let result = child_handshake(
            &client,
            sessions.dap_id,
            &breakpoints,
            exception_mode,
            &arguments,
            initialized_rx,
            |capabilities, exception_filters| async move {
                registered_sessions
                    .children
                    .lock()
                    .await
                    .push(ChildSession {
                        id,
                        client: registered_client,
                        capabilities,
                        exception_filters,
                        event_handle,
                    });
            },
        )
        .await;
        if let Err(error) = result {
            sessions.forget(id).await;
            events_abort.abort();
            let _ = app_handle.emit(
                "dap_log",
                serde_json::json!({
                    "sessionId": sessions.session_id,
                    "adapter": sessions.dap_id,
                    "line": format!("Could not start a child debug session: {error}"),
                }),
            );
        }
    }
    for handle in pipes {
        handle.abort();
    }
}

fn pipe(
    mut from: mpsc::UnboundedReceiver<Value>,
    to: mpsc::UnboundedSender<Value>,
) -> JoinHandle<()> {
    tokio::spawn(async move {
        while let Some(value) = from.recv().await {
            if to.send(value).is_err() {
                break;
            }
        }
    })
}

/// Shows a child session's events like the session's own; a child that ends is forgotten.
async fn forward_child_events(
    app_handle: AppHandle,
    sessions: Arc<ChildSessions>,
    id: u64,
    mut events: mpsc::UnboundedReceiver<DapEventMessage>,
    initialized_tx: oneshot::Sender<()>,
) {
    let mut initialized_tx = Some(initialized_tx);
    while let Some(message) = events.recv().await {
        if message.event == "initialized" {
            if let Some(tx) = initialized_tx.take() {
                let _ = tx.send(());
            }
        }
        if message.event == "stopped" {
            sessions.note_stopped(id).await;
        }
        let _ = app_handle.emit(
            "dap_event",
            DapEvent {
                session_id: sessions.session_id.clone(),
                event: message.event,
                body: message.body,
            },
        );
    }
    sessions.forget(id).await;
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};

    async fn read_frame<R: tokio::io::AsyncRead + Unpin>(reader: &mut BufReader<R>) -> Value {
        let mut length = 0usize;
        let mut line = String::new();
        loop {
            line.clear();
            reader.read_line(&mut line).await.unwrap();
            if line.trim().is_empty() {
                break;
            }
            if let Some(value) = line.trim().strip_prefix("Content-Length: ") {
                length = value.parse().unwrap();
            }
        }
        let mut body = vec![0u8; length];
        reader.read_exact(&mut body).await.unwrap();
        serde_json::from_slice(&body).unwrap()
    }

    async fn write_frame<W: tokio::io::AsyncWrite + Unpin>(writer: &mut W, value: Value) {
        let body = serde_json::to_vec(&value).unwrap();
        writer
            .write_all(format!("Content-Length: {}\r\n\r\n", body.len()).as_bytes())
            .await
            .unwrap();
        writer.write_all(&body).await.unwrap();
    }

    /// A js-debug-like child: answers `launch` only after `configurationDone`.
    async fn fake_child(listener: tokio::net::TcpListener) -> Vec<String> {
        let (stream, _) = listener.accept().await.unwrap();
        let (reader, mut writer) = stream.into_split();
        let mut reader = BufReader::new(reader);
        let mut seen = Vec::new();
        let mut launch_seq = None;
        let mut seq = 100;
        loop {
            let request = read_frame(&mut reader).await;
            let command = request["command"].as_str().unwrap().to_string();
            seen.push(match command.as_str() {
                "setBreakpoints" => format!(
                    "setBreakpoints {} {}",
                    request["arguments"]["source"]["path"].as_str().unwrap(),
                    request["arguments"]["breakpoints"][0]["line"]
                ),
                "launch" => format!(
                    "launch {}",
                    request["arguments"]["__pendingTargetId"].as_str().unwrap()
                ),
                other => other.to_string(),
            });
            let respond = |command: &str, request_seq: &Value, seq: i64| {
                json!({ "seq": seq, "type": "response", "request_seq": request_seq,
                        "success": true, "command": command, "body": {} })
            };
            seq += 1;
            match command.as_str() {
                "initialize" => {
                    write_frame(&mut writer, respond("initialize", &request["seq"], seq)).await;
                    write_frame(
                        &mut writer,
                        json!({ "seq": seq + 1, "type": "event", "event": "initialized" }),
                    )
                    .await;
                    seq += 1;
                }
                "launch" => launch_seq = Some(request["seq"].clone()),
                "configurationDone" => {
                    write_frame(&mut writer, respond(&command, &request["seq"], seq)).await;
                    let launch = launch_seq.take().expect("launch before configurationDone");
                    write_frame(&mut writer, respond("launch", &launch, seq + 1)).await;
                    return seen;
                }
                _ => write_frame(&mut writer, respond(&command, &request["seq"], seq)).await,
            }
        }
    }

    #[tokio::test]
    async fn a_child_session_gets_the_breakpoints_and_its_launch_configuration() {
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
            .await
            .unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = tokio::spawn(fake_child(listener));

        let (client, mut events) = DapClient::connect_tcp(port).await.unwrap();
        let (initialized_tx, initialized_rx) = oneshot::channel();
        tokio::spawn(async move {
            let mut tx = Some(initialized_tx);
            while let Some(event) = events.recv().await {
                if event.event == "initialized" {
                    if let Some(tx) = tx.take() {
                        let _ = tx.send(());
                    }
                }
            }
        });
        let breakpoints = BTreeMap::from([(
            "/app/main.js".to_string(),
            vec![serde_json::from_value::<DapSourceBreakpoint>(json!({ "line": 3 })).unwrap()],
        )]);
        let arguments = json!({
            "request": "launch",
            "configuration": { "type": "pwa-node", "__pendingTargetId": "target-1" }
        });

        child_handshake(
            &client,
            "pwa-node",
            &breakpoints,
            ExceptionMode::default(),
            &arguments,
            initialized_rx,
            |_, _| async {},
        )
        .await
        .unwrap();

        assert_eq!(
            server.await.unwrap(),
            [
                "initialize",
                "setBreakpoints /app/main.js 3",
                "launch target-1",
                "configurationDone"
            ]
        );
    }

    #[tokio::test]
    async fn requests_go_to_the_child_that_stopped_last() {
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
            .await
            .unwrap();
        let port = listener.local_addr().unwrap().port();
        let sessions = ChildSessions::new("pwa-node", "1".to_string());
        for (id, log_points) in [(1, true), (2, false)] {
            let (client, _events) = DapClient::connect_tcp(port).await.unwrap();
            sessions.children.lock().await.push(ChildSession {
                id,
                client,
                capabilities: DapCapabilities {
                    supports_log_points: log_points,
                    ..DapCapabilities::default()
                },
                exception_filters: Vec::new(),
                event_handle: tokio::spawn(async {}),
            });
        }
        let log_points = |active: Option<(DapClient, DapCapabilities)>| {
            active.map(|(_, capabilities)| capabilities.supports_log_points)
        };

        assert_eq!(log_points(sessions.active().await), Some(false));
        sessions.note_stopped(1).await;
        assert_eq!(log_points(sessions.active().await), Some(true));
        sessions.forget(1).await;
        assert_eq!(log_points(sessions.active().await), Some(false));
    }

    #[tokio::test]
    async fn a_start_request_without_launch_or_attach_is_refused() {
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
            .await
            .unwrap();
        let port = listener.local_addr().unwrap().port();
        let (client, _events) = DapClient::connect_tcp(port).await.unwrap();
        let (_tx, rx) = oneshot::channel();

        let result = child_handshake(
            &client,
            "pwa-node",
            &BTreeMap::new(),
            ExceptionMode::default(),
            &json!({ "request": "terminate", "configuration": {} }),
            rx,
            |_, _| async {},
        )
        .await;

        assert!(result.is_err());
    }
}
