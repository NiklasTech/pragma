mod cmdline;
mod commands;
mod detection;
mod detection_js;
mod detection_langs;
mod detection_tools;
mod detection_vscode;
mod env_file;
mod job;
mod manager;
mod output_log;
mod process;
mod pty_spawn;
pub mod server_commands;
mod types;
mod usage;

pub(crate) use cmdline::{parse_command, resolve_cwd};
pub use commands::{
    check_port_in_use, kill_process_by_port, run_detect_configs, run_launch_configs,
    run_list_configs, run_output_snapshot, run_resize, run_save_configs, run_start, run_stop,
    run_write,
};
pub(crate) use env_file::process_env;
pub use manager::RunManager;
pub use types::{DebugConfig, RunConfig, RunKind, RunStatus};
pub use usage::run_usage;

#[doc(hidden)]
pub use commands::{
    __cmd__check_port_in_use, __cmd__kill_process_by_port, __cmd__run_detect_configs,
    __cmd__run_launch_configs, __cmd__run_list_configs, __cmd__run_output_snapshot,
    __cmd__run_resize, __cmd__run_save_configs, __cmd__run_start, __cmd__run_stop,
    __cmd__run_write, __tauri_command_name_check_port_in_use,
    __tauri_command_name_kill_process_by_port, __tauri_command_name_run_detect_configs,
    __tauri_command_name_run_launch_configs, __tauri_command_name_run_list_configs,
    __tauri_command_name_run_output_snapshot, __tauri_command_name_run_resize,
    __tauri_command_name_run_save_configs, __tauri_command_name_run_start,
    __tauri_command_name_run_stop, __tauri_command_name_run_write,
};
#[doc(hidden)]
pub use usage::{__cmd__run_usage, __tauri_command_name_run_usage};
