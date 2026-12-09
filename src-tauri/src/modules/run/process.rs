use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

#[cfg(windows)]
use crate::platform::new_std_command;
use portable_pty::Child;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use super::cmdline::resolve_cwd;
use super::env_file::process_env;
use super::job::ProcessJob;
use super::manager::{RunManager, RunTerminal};
use super::pty_spawn::{spawn, spawn_reader, RunPty};
use super::types::{RunConfig, RunStatus};

#[derive(Debug, Clone, Serialize)]
struct RunOutputEvent {
    process_id: String,
    data: String,
    seq: u64,
}

#[derive(Debug, Clone, Serialize)]
struct RunStatusEvent {
    process_id: String,
    status: RunStatus,
    exit_code: Option<i32>,
}

pub(super) fn emit_output(app: &AppHandle, process_id: &str, data: String) {
    let state = app.state::<RunManager>();
    // Numbering and sending under one lock keeps the events in the order of their numbers.
    let mut output = state.output.lock().unwrap_or_else(|e| e.into_inner());
    let seq = output.append(process_id, &data);
    let _ = app.emit(
        "run_output",
        RunOutputEvent {
            process_id: process_id.to_string(),
            data,
            seq,
        },
    );
}

pub(super) fn emit_status(
    app: &AppHandle,
    process_id: &str,
    status: RunStatus,
    exit_code: Option<i32>,
) {
    let _ = app.emit(
        "run_status_changed",
        RunStatusEvent {
            process_id: process_id.to_string(),
            status,
            exit_code,
        },
    );
}

/// Ends the process and everything it started: its own group and the group an interactive shell
/// put the command in (the PTY's foreground group).
#[cfg(unix)]
pub(super) fn kill_process_tree(pgid: i32, foreground: Option<i32>) {
    let groups: Vec<i32> = std::iter::once(pgid)
        .chain(foreground.filter(|group| *group != pgid && *group > 1))
        .filter(|group| *group > 1)
        .collect();
    for signal in [libc::SIGTERM, libc::SIGKILL] {
        for group in &groups {
            // SAFETY: plain signal delivery to process groups this process started.
            unsafe {
                libc::killpg(*group, signal);
            }
        }
        if signal == libc::SIGTERM {
            std::thread::sleep(std::time::Duration::from_millis(200));
        }
    }
}

#[cfg(windows)]
pub(super) fn kill_process_tree(pgid: i32, _foreground: Option<i32>) {
    // The job object ends the tree first; this covers a process that got no job.
    let _ = new_std_command("taskkill")
        .args(["/T", "/F", "/PID", &pgid.to_string()])
        .output();
}

/// Hands a started PTY's output to the frontend and returns its terminal for input and resizing.
pub(super) fn attach(
    app: &AppHandle,
    process_id: &str,
    pty: RunPty,
) -> (Box<dyn Child + Send + Sync>, i32, Arc<Mutex<RunTerminal>>) {
    spawn_reader(app.clone(), process_id.to_string(), pty.reader);
    let terminal = Arc::new(Mutex::new(RunTerminal {
        master: pty.master,
        writer: pty.writer,
    }));
    (pty.child, pty.pid, terminal)
}

/// A job for a started process. Without one, stopping falls back to `taskkill /T`.
pub(super) fn process_job(pid: i32) -> Option<ProcessJob> {
    let pid = u32::try_from(pid).ok()?;
    ProcessJob::for_process(pid)
        .map_err(|e| log::warn!("[Run] no job object for {pid}: {e}"))
        .ok()
}

fn restart_delay_ms(attempt: u32) -> u64 {
    // Exponential backoff: 1s, 2s, 4s, 8s, 16s, ... capped at 30s.
    (1000u64 * 2u64.pow(attempt.min(5))).min(30000)
}

pub(super) fn wait_loop(
    app: AppHandle,
    workspace_root: String,
    config: RunConfig,
    process_id: String,
    mut child: Box<dyn Child + Send + Sync>,
    stop_requested: Arc<AtomicBool>,
) {
    let mut attempt: u32 = 0;

    loop {
        let status = child.wait();
        let exit_code = status
            .ok()
            .map(|status| i32::try_from(status.exit_code()).unwrap_or(i32::MAX));
        let failed = exit_code != Some(0);

        // A process the user stopped ends on a signal, which is not a failure.
        if !failed || stop_requested.load(Ordering::SeqCst) {
            emit_status(&app, &process_id, RunStatus::Stopped, exit_code);
            break;
        }

        emit_status(&app, &process_id, RunStatus::Failed, exit_code);
        emit_output(
            &app,
            &process_id,
            format!(
                "Process exited with code {}\r\n",
                exit_code
                    .map(|c| c.to_string())
                    .unwrap_or_else(|| "unknown".to_string())
            ),
        );

        if !config.auto_restart || stop_requested.load(Ordering::SeqCst) || attempt >= 5 {
            break;
        }

        attempt += 1;
        let delay = restart_delay_ms(attempt);
        std::thread::sleep(std::time::Duration::from_millis(delay));

        if stop_requested.load(Ordering::SeqCst) {
            break;
        }

        let cwd = resolve_cwd(config.cwd.as_deref(), &workspace_root);
        let env = process_env(&cwd, &config.env_files(), &config.env).env;
        let pty = match spawn(&config, &cwd, &env) {
            Ok(pty) => pty,
            Err(e) => {
                emit_status(&app, &process_id, RunStatus::Failed, None);
                emit_output(
                    &app,
                    &process_id,
                    format!("Failed to restart process: {e}\r\n"),
                );
                break;
            }
        };
        let mut new_child = pty.child;
        let new_pgid = pty.pid;
        let state = app.state::<RunManager>();
        let mut processes = state.processes.lock().unwrap_or_else(|e| e.into_inner());
        let Some(instance) = processes.get_mut(&process_id) else {
            // Process was stopped while sleeping; kill the orphan we just spawned.
            drop(processes);
            let _ = new_child.kill();
            let _ = new_child.wait();
            break;
        };
        let (new_child, _, terminal) = attach(
            &app,
            &process_id,
            RunPty {
                child: new_child,
                ..pty
            },
        );
        instance.pgid = new_pgid;
        instance.terminal = Some(terminal);
        instance.job = process_job(new_pgid);
        drop(processes);

        emit_status(&app, &process_id, RunStatus::Running, None);
        child = new_child;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restart_delay_ms_caps_at_30s() {
        assert_eq!(restart_delay_ms(0), 1000);
        assert_eq!(restart_delay_ms(1), 2000);
        assert_eq!(restart_delay_ms(4), 16000);
        assert_eq!(restart_delay_ms(5), 30000);
        assert_eq!(restart_delay_ms(10), 30000);
    }
}
