use crate::modules::dap::attach_args::{build_attach_arguments, AttachTarget};
use crate::modules::dap::breakpoints::to_request_breakpoints;
use crate::modules::dap::client::DapClient;
use crate::modules::dap::exceptions::{self, ExceptionMode};
use crate::modules::dap::types::{
    build_launch_arguments, DapCapabilities, DapFileBreakpoints, DapInitializeArguments,
    DapSessionStatus, DapStartRequest, DapStatusEvent,
};
use crate::modules::run::{parse_command, process_env, resolve_cwd};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::process::Child;
use tokio::sync::{Mutex, RwLock};

use super::adapters::{adapters_dir, check_adapter_available, resolve_adapter, ADAPTERS};
use super::child_sessions::{run_child_sessions, ChildSessions};
use super::node_watchdog;

const INITIALIZED_WAIT_TIMEOUT: Duration = Duration::from_secs(3);
const DISCONNECT_TIMEOUT_MS: u64 = 2_000;
const EXIT_WAIT_TIMEOUT: Duration = Duration::from_secs(1);

struct LaunchParams<'a> {
    adapter: &'a str,
    dap_id: &'a str,
    request: &'a str,
    name: &'a str,
    program: &'a str,
    args: &'a [String],
    cwd: &'a str,
    env: &'a HashMap<String, String>,
    attach: AttachTarget,
    exceptions: ExceptionMode,
}

pub(super) struct RunningSession {
    /// The adapter id (`node`, `python`, ...), which says the files its breakpoints apply to.
    pub(super) adapter: String,
    pub(super) client: DapClient,
    capabilities: DapCapabilities,
    /// The exception filters the adapter offers.
    pub(super) exception_filters: Vec<String>,
    // An attached process outlives the session; only launched ones are terminated.
    terminate_debuggee: bool,
    child: Arc<Mutex<Child>>,
    event_handle: tokio::task::JoinHandle<()>,
    log_handle: tokio::task::JoinHandle<()>,
    pub(super) children: Arc<ChildSessions>,
    child_handle: Option<tokio::task::JoinHandle<()>>,
}

/// The running debug sessions by id; several can run at once.
pub(super) type SessionMap = Arc<RwLock<HashMap<String, Arc<RunningSession>>>>;

pub struct DapManager {
    pub(super) app_handle: AppHandle,
    pub(super) sessions: SessionMap,
    next_id: AtomicU64,
}

impl DapManager {
    pub fn new(app_handle: AppHandle) -> Self {
        Self {
            app_handle,
            sessions: Arc::new(RwLock::new(HashMap::new())),
            next_id: AtomicU64::new(1),
        }
    }

    pub fn managed(app_handle: AppHandle) -> Self {
        Self::new(app_handle)
    }

    /// Starts a debug session next to the running ones and returns its id.
    pub async fn start_session(
        &self,
        params: DapStartRequest,
    ) -> std::result::Result<String, String> {
        let id = self.next_id.fetch_add(1, Ordering::SeqCst).to_string();
        let adapter = params.adapter.as_str();
        let entry = ADAPTERS
            .iter()
            .find(|a| a.id == adapter)
            .ok_or_else(|| format!("No debug adapter registered for '{adapter}'"))?;

        let adapters_dir = adapters_dir(&self.app_handle).ok();
        if adapter == "node" {
            // Without the script js-debug still runs; it only would not end with a crashed Pragma.
            if let Some(dir) = adapters_dir.as_deref() {
                let _ = node_watchdog::ensure(dir);
            }
        }
        let config = resolve_adapter(adapter, adapters_dir.as_deref(), &params.workspace_root)
            .ok_or_else(|| format!("No debug adapter registered for '{adapter}'"))?;

        if !check_adapter_available(adapter, adapters_dir.as_deref()).await {
            let hint = entry
                .install_hint
                .map(|h| format!(" Install it with: {h}"))
                .unwrap_or_default();
            return Err(format!(
                "Debug adapter '{}' is not available.{hint}",
                entry.label
            ));
        }

        let request = params.request.as_deref().unwrap_or("launch");
        let (program, mut args) = parse_command(&params.command);
        args.extend(params.args);
        if program.is_empty() && request == "launch" {
            return Err("Empty command".to_string());
        }
        let cwd = resolve_cwd(params.cwd.as_deref(), &params.workspace_root);
        let env = process_env(&cwd, &params.env_files, &params.env).env;
        let name = params.name.clone().unwrap_or_else(|| adapter.to_string());

        let _ = self.app_handle.emit(
            "dap_status_changed",
            DapStatusEvent {
                session_id: id.clone(),
                status: DapSessionStatus::Starting,
                adapter: Some(adapter.to_string()),
                name: Some(name.clone()),
                error: None,
            },
        );

        let (client, child, events, stderr_lines) = match DapClient::start(config).await {
            Ok(parts) => parts,
            Err(e) => {
                self.emit_status(&id, DapSessionStatus::Error, Some(e.to_string()));
                return Err(e.to_string());
            }
        };

        let child = Arc::new(Mutex::new(child));
        let children = Arc::new(ChildSessions::new(entry.dap_id, id.clone()));
        children.set_exceptions(params.exceptions).await;
        for file in &params.breakpoints {
            children.remember(&file.path, &file.breakpoints).await;
        }
        // A TCP adapter can open child sessions on further connections (js-debug does).
        let child_handle = client.port().map(|port| {
            tokio::spawn(run_child_sessions(
                self.app_handle.clone(),
                port,
                Arc::clone(&children),
                client.start_debugging_requests(),
            ))
        });
        let ended = client.port().map(|_| Arc::new(AtomicBool::new(false)));
        let (initialized_tx, initialized_rx) = tokio::sync::oneshot::channel::<()>();
        let event_handle = tokio::spawn(Self::forward_events(
            self.app_handle.clone(),
            id.clone(),
            Arc::clone(&self.sessions),
            events,
            Some(initialized_tx),
            ended.clone(),
        ));
        let log_handle = tokio::spawn(Self::forward_logs(
            self.app_handle.clone(),
            adapter.to_string(),
            id.clone(),
            stderr_lines,
        ));

        let launch = LaunchParams {
            adapter,
            dap_id: entry.dap_id,
            request,
            name: &name,
            program: &program,
            args: &args,
            cwd: &cwd,
            env: &env,
            attach: AttachTarget {
                host: params.host,
                port: params.port,
                process_id: params.process_id,
            },
            exceptions: params.exceptions,
        };
        let result = self
            .handshake(&client, &launch, params.breakpoints, initialized_rx)
            .await;

        let (capabilities, exception_filters) = match result {
            Ok(answer) => answer,
            Err(e) => {
                let _ = child.lock().await.start_kill();
                event_handle.abort();
                log_handle.abort();
                if let Some(handle) = child_handle {
                    handle.abort();
                }
                self.emit_status(&id, DapSessionStatus::Error, Some(e.clone()));
                return Err(e);
            }
        };

        {
            let mut sessions = self.sessions.write().await;
            sessions.insert(
                id.clone(),
                Arc::new(RunningSession {
                    adapter: adapter.to_string(),
                    client,
                    capabilities,
                    exception_filters,
                    terminate_debuggee: request != "attach",
                    child,
                    event_handle,
                    log_handle,
                    children,
                    child_handle,
                }),
            );
        }

        // The program can end before the handshake returns; then the session ends right away.
        if ended.is_some_and(|ended| ended.load(Ordering::SeqCst)) {
            let session = self.sessions.write().await.remove(&id);
            if let Some(session) = session {
                Self::stop_running_session(&session).await;
            }
            self.emit_status(&id, DapSessionStatus::Stopped, None);
            return Ok(id);
        }

        self.emit_status(&id, DapSessionStatus::Running, None);
        Ok(id)
    }

    async fn handshake(
        &self,
        client: &DapClient,
        launch: &LaunchParams<'_>,
        breakpoints: Vec<DapFileBreakpoints>,
        initialized_rx: tokio::sync::oneshot::Receiver<()>,
    ) -> std::result::Result<(DapCapabilities, Vec<String>), String> {
        let initialize_body = client
            .request(
                "initialize",
                Some(
                    serde_json::to_value(DapInitializeArguments::new(launch.dap_id))
                        .map_err(|e| e.to_string())?,
                ),
                None,
            )
            .await
            .map_err(|e| e.to_string())?;
        let exception_filters = exceptions::offered_filters(&initialize_body);
        let capabilities: DapCapabilities =
            serde_json::from_value(initialize_body).unwrap_or_default();
        // Exception filters are an extra; an adapter that refuses them still debugs.
        let configure_exceptions =
            || exceptions::send(client, &exception_filters, launch.exceptions);

        let arguments = if launch.request == "attach" {
            build_attach_arguments(
                launch.adapter,
                launch.name,
                launch.args,
                launch.cwd,
                &launch.attach,
            )?
        } else {
            build_launch_arguments(
                launch.adapter,
                launch.request,
                launch.name,
                launch.program,
                launch.args,
                launch.cwd,
                launch.env,
            )?
        };

        if launch.adapter == "python" || launch.adapter == "lldb" {
            // debugpy and CodeLLDB send `initialized` only after the launch request and answer it
            // after configurationDone, so the breakpoints and configurationDone follow that event.
            let configure = async {
                let _ = tokio::time::timeout(INITIALIZED_WAIT_TIMEOUT, initialized_rx).await;
                send_breakpoints(client, &breakpoints, capabilities).await?;
                let _ = configure_exceptions().await;
                let _ = client.request("configurationDone", None, None).await;
                Ok::<(), String>(())
            };
            let (started, configured) = tokio::join!(
                client.request(launch.request, Some(arguments), None),
                configure
            );
            started.map_err(|e| e.to_string())?;
            configured?;
            return Ok((capabilities, exception_filters));
        }

        // The adapter signals readiness for configuration requests with the
        // `initialized` event; some adapters accept them right away, so a
        // timeout only delays the start instead of failing it.
        let _ = tokio::time::timeout(INITIALIZED_WAIT_TIMEOUT, initialized_rx).await;
        send_breakpoints(client, &breakpoints, capabilities).await?;
        let _ = configure_exceptions().await;

        if launch.adapter == "node" {
            // js-debug may answer the launch only after configurationDone.
            let (started, _) = tokio::join!(
                client.request(launch.request, Some(arguments), None),
                client.request("configurationDone", None, None)
            );
            started.map_err(|e| e.to_string())?;
        } else {
            client
                .request(launch.request, Some(arguments), None)
                .await
                .map_err(|e| e.to_string())?;

            // Not every adapter supports configurationDone; ignore its failure.
            // It is sent after launch because some adapters start the debuggee on
            // launch and expect configuration to be complete by the time they run.
            let _ = client.request("configurationDone", None, None).await;
        }

        Ok((capabilities, exception_filters))
    }

    pub async fn stop_session(&self, session_id: &str) -> std::result::Result<(), String> {
        let session = self.sessions.write().await.remove(session_id);
        let session = session.ok_or_else(|| NO_SESSION.to_string())?;
        Self::stop_running_session(&session).await;
        self.emit_status(session_id, DapSessionStatus::Stopped, None);
        Ok(())
    }

    pub async fn shutdown_all(&self) {
        let sessions: Vec<_> = self.sessions.write().await.drain().collect();
        for (_, session) in sessions {
            Self::stop_running_session(&session).await;
        }
    }

    pub(super) async fn stop_running_session(session: &RunningSession) {
        session.children.stop_all().await;
        if let Some(handle) = &session.child_handle {
            handle.abort();
        }
        let _ = session
            .client
            .request(
                "disconnect",
                Some(serde_json::json!({ "terminateDebuggee": session.terminate_debuggee })),
                Some(DISCONNECT_TIMEOUT_MS),
            )
            .await;

        let exited = tokio::time::timeout(EXIT_WAIT_TIMEOUT, async {
            loop {
                {
                    let mut child = session.child.lock().await;
                    match child.try_wait() {
                        Ok(Some(_)) | Err(_) => return,
                        Ok(None) => {}
                    }
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        })
        .await;

        if exited.is_err() {
            let mut child = session.child.lock().await;
            let _ = child.start_kill();
        }

        session.event_handle.abort();
        session.log_handle.abort();
    }

    /// The child session of `session_id` that stopped last, else the session itself.
    pub(super) async fn get_client(
        &self,
        session_id: &str,
    ) -> std::result::Result<DapClient, String> {
        let session = self.get_session(session_id).await?;
        Ok(match session.children.active().await {
            Some((client, _)) => client,
            None => session.client.clone(),
        })
    }

    pub(super) async fn get_session(
        &self,
        session_id: &str,
    ) -> std::result::Result<Arc<RunningSession>, String> {
        self.sessions
            .read()
            .await
            .get(session_id)
            .cloned()
            .ok_or_else(|| NO_SESSION.to_string())
    }

    /// Every running session, oldest first.
    pub(super) async fn all_sessions(&self) -> Vec<Arc<RunningSession>> {
        let sessions = self.sessions.read().await;
        let mut ids: Vec<&String> = sessions.keys().collect();
        ids.sort_by_key(|id| id.parse::<u64>().unwrap_or(u64::MAX));
        ids.into_iter()
            .map(|id| Arc::clone(&sessions[id]))
            .collect()
    }

    fn emit_status(&self, session_id: &str, status: DapSessionStatus, error: Option<String>) {
        let _ = self.app_handle.emit(
            "dap_status_changed",
            DapStatusEvent {
                session_id: session_id.to_string(),
                status,
                adapter: None,
                name: None,
                error,
            },
        );
    }
}

impl RunningSession {
    /// The session and all its child sessions, the newest last.
    pub(super) async fn clients(&self) -> Vec<(DapClient, DapCapabilities)> {
        let mut clients = vec![(self.client.clone(), self.capabilities)];
        clients.extend(self.children.clients().await);
        clients
    }
}

const NO_SESSION: &str = "No such debug session; it may have ended.";

/// Sends the breakpoints of every file that has some.
async fn send_breakpoints(
    client: &DapClient,
    breakpoints: &[DapFileBreakpoints],
    capabilities: DapCapabilities,
) -> std::result::Result<(), String> {
    for file in breakpoints {
        if file.breakpoints.is_empty() {
            continue;
        }
        client
            .request(
                "setBreakpoints",
                Some(serde_json::json!({
                    "source": { "path": file.path },
                    "breakpoints": to_request_breakpoints(&file.breakpoints, capabilities),
                    "sourceModified": false,
                })),
                None,
            )
            .await
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}
