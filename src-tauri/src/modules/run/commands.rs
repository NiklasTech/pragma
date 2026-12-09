use std::io::Write;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use crate::modules::workspace_trust::require_trusted;
use portable_pty::PtySize;
use tauri::{AppHandle, State};

use super::cmdline::resolve_cwd;
use super::detection::{detect_python_suggestion, detect_tauri_suggestion, detect_vite_suggestion};
use super::detection_js::detect_js_suggestions;
use super::detection_langs::detect_language_suggestions;
use super::detection_tools::{
    detect_cargo_suggestions, detect_compose_suggestions, detect_go_suggestions,
    detect_just_suggestions, detect_make_suggestions,
};
use super::detection_vscode::{detect_vscode_suggestions, launch_entries, LaunchEntry};
use super::env_file::process_env;
use super::manager::{RunInstance, RunManager};
use super::output_log::OutputSnapshot;
use super::process::{attach, emit_output, emit_status, process_job, wait_loop};
use super::pty_spawn::spawn;
use super::types::{RunConfig, RunConfigFile, RunStatus};

#[tauri::command(async)]
pub fn run_list_configs(workspace_root: String) -> Result<Vec<RunConfig>, String> {
    let config_path = Path::new(&workspace_root).join(".pragma").join("run.json");

    if !config_path.exists() {
        return Ok(Vec::new());
    }

    let content = std::fs::read_to_string(&config_path)
        .map_err(|e| format!("Failed to read run config: {e}"))?;

    let mut config_file: RunConfigFile =
        serde_json::from_str(&content).map_err(|e| format!("Failed to parse run config: {e}"))?;

    // One-time migration: ensure every saved config has a stable id.
    let mut changed = false;
    for config in &mut config_file.configurations {
        if config.id.is_none() || config.id.as_ref().is_some_and(|id| id.is_empty()) {
            config.id = Some(uuid::Uuid::new_v4().to_string());
            changed = true;
        }
    }

    if changed {
        let content = serde_json::to_string_pretty(&config_file)
            .map_err(|e| format!("Failed to serialize run config: {e}"))?;
        let _ = std::fs::write(&config_path, content);
    }

    Ok(config_file.configurations)
}

#[tauri::command(async)]
pub fn run_detect_configs(workspace_root: String) -> Result<Vec<RunConfig>, String> {
    let root = Path::new(&workspace_root);
    if !root.exists() || !root.is_dir() {
        return Ok(Vec::new());
    }

    let mut suggestions = Vec::new();
    suggestions.extend(detect_js_suggestions(&workspace_root));

    if let Some(s) = detect_vite_suggestion(&workspace_root) {
        suggestions.push(s);
    }
    if let Some(s) = detect_tauri_suggestion(&workspace_root) {
        suggestions.push(s);
    }
    if let Some(s) = detect_python_suggestion(&workspace_root) {
        suggestions.push(s);
    }
    suggestions.extend(detect_cargo_suggestions(&workspace_root));
    suggestions.extend(detect_go_suggestions(&workspace_root));
    suggestions.extend(detect_make_suggestions(&workspace_root));
    suggestions.extend(detect_just_suggestions(&workspace_root));
    suggestions.extend(detect_compose_suggestions(&workspace_root));
    suggestions.extend(detect_language_suggestions(&workspace_root));
    suggestions.extend(detect_vscode_suggestions(&workspace_root));

    Ok(suggestions)
}

/// The configurations of `.vscode/launch.json`, with `${file}` and friends taken from
/// `active_file`, the file open in the editor.
#[tauri::command(async)]
pub fn run_launch_configs(
    workspace_root: String,
    active_file: Option<String>,
) -> Result<Vec<LaunchEntry>, String> {
    if !Path::new(&workspace_root).is_dir() {
        return Ok(Vec::new());
    }
    Ok(launch_entries(&workspace_root, active_file.as_deref()))
}

#[tauri::command(async)]
pub fn run_save_configs(workspace_root: String, mut configs: Vec<RunConfig>) -> Result<(), String> {
    let pragma_dir = Path::new(&workspace_root).join(".pragma");
    if !pragma_dir.exists() {
        std::fs::create_dir_all(&pragma_dir)
            .map_err(|e| format!("Failed to create .pragma directory: {e}"))?;
    }

    for config in &mut configs {
        if config.id.is_none() || config.id.as_ref().is_some_and(|id| id.is_empty()) {
            config.id = Some(uuid::Uuid::new_v4().to_string());
        }
    }

    let config_path = pragma_dir.join("run.json");
    let file = RunConfigFile {
        configurations: configs,
    };
    let content = serde_json::to_string_pretty(&file)
        .map_err(|e| format!("Failed to serialize run config: {e}"))?;

    std::fs::write(&config_path, content)
        .map_err(|e| format!("Failed to write run config: {e}"))?;

    Ok(())
}

#[tauri::command(async)]
pub fn check_port_in_use(port: u16) -> Result<bool, String> {
    Ok(crate::platform::check_port_in_use(port))
}

#[tauri::command(async)]
pub fn kill_process_by_port(port: u16) -> Result<(), String> {
    crate::platform::kill_process_by_port(port)
}

#[tauri::command(async)]
pub fn run_start(
    app: AppHandle,
    state: State<'_, RunManager>,
    workspace_root: String,
    config: RunConfig,
) -> Result<String, String> {
    require_trusted(&app, &workspace_root, "run configurations")?;
    let process_id = uuid::Uuid::new_v4().to_string();
    let cwd = resolve_cwd(config.cwd.as_deref(), &workspace_root);
    if config.command.trim().is_empty() {
        return Err("Empty command".to_string());
    }

    let loaded = process_env(&cwd, &config.env_files(), &config.env);
    let pty = spawn(&config, &cwd, &loaded.env)?;
    let (child, pgid, terminal) = attach(&app, &process_id, pty);
    let stop_requested = Arc::new(AtomicBool::new(false));

    {
        let mut processes = state.processes.lock().map_err(|e| e.to_string())?;
        processes.insert(
            process_id.clone(),
            RunInstance {
                pgid,
                stop_requested: stop_requested.clone(),
                terminal: Some(terminal),
                job: process_job(pgid),
            },
        );
    }

    emit_status(&app, &process_id, RunStatus::Running, None);
    emit_output(
        &app,
        &process_id,
        format!("> {} (in {})\r\n", config.command.trim(), cwd),
    );
    for path in &loaded.missing {
        emit_output(
            &app,
            &process_id,
            format!("No env file at {}\r\n", path.display()),
        );
    }

    let app_handle = app.clone();
    let pid = process_id.clone();
    let ws = workspace_root.clone();
    let cfg = config.clone();
    std::thread::spawn(move || {
        wait_loop(app_handle, ws, cfg, pid, child, stop_requested);
    });

    Ok(process_id)
}

#[tauri::command(async)]
pub fn run_stop(state: State<'_, RunManager>, process_id: String) -> Result<(), String> {
    let instance = {
        let mut processes = state.processes.lock().map_err(|e| e.to_string())?;
        processes.remove(&process_id)
    };

    if let Some(instance) = instance {
        instance.stop_requested.store(true, Ordering::SeqCst);
        instance.kill();
    }
    Ok(())
}

/// The output a process printed so far, for a run tab that opens after it started.
#[tauri::command(async)]
pub fn run_output_snapshot(
    state: State<'_, RunManager>,
    process_id: String,
) -> Result<OutputSnapshot, String> {
    let output = state.output.lock().map_err(|e| e.to_string())?;
    Ok(output.snapshot(&process_id))
}

const MAX_INPUT_BYTES: usize = 64 * 1024;

/// Types into a running process, e.g. to answer a prompt.
#[tauri::command(async)]
pub fn run_write(
    state: State<'_, RunManager>,
    process_id: String,
    data: String,
) -> Result<(), String> {
    if data.len() > MAX_INPUT_BYTES {
        return Err("Input is too large".to_string());
    }
    let terminal = terminal_of(&state, &process_id)?;
    let mut terminal = terminal.lock().map_err(|e| e.to_string())?;
    terminal
        .writer
        .write_all(data.as_bytes())
        .and_then(|()| terminal.writer.flush())
        .map_err(|e| e.to_string())
}

/// Matches the process's terminal to the view that shows it.
#[tauri::command(async)]
pub fn run_resize(
    state: State<'_, RunManager>,
    process_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let terminal = terminal_of(&state, &process_id)?;
    let terminal = terminal.lock().map_err(|e| e.to_string())?;
    terminal
        .master
        .resize(PtySize {
            rows: rows.clamp(2, 500),
            cols: cols.clamp(10, 1000),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| e.to_string())
}

fn terminal_of(
    state: &RunManager,
    process_id: &str,
) -> Result<Arc<std::sync::Mutex<super::manager::RunTerminal>>, String> {
    let processes = state.processes.lock().map_err(|e| e.to_string())?;
    processes
        .get(process_id)
        .and_then(|instance| instance.terminal.clone())
        .ok_or_else(|| format!("No running process {process_id}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detect_configs_returns_empty_for_missing_workspace() {
        let suggestions =
            run_detect_configs("/nonexistent/path/that/should/not/exist".to_string()).unwrap();
        assert!(suggestions.is_empty());
    }
}
