pub mod ai;
mod app_menu;
pub mod cli;
#[cfg(test)]
mod command_permissions;
pub mod commands;
mod dev_identifier;
#[cfg(target_os = "macos")]
mod macos_chrome;
pub mod modules;
pub mod platform;
mod quit;
mod shutdown;
pub mod window;
mod window_buttons;

use ai::acp::AcpSessionManager;
use ai::child_sessions::ChildSessionServer;
use modules::dap::DapManager;
use modules::lsp::LspManager;
use modules::pty::PtyManager;
use modules::run::RunManager;
use tauri::Manager;
use tauri_plugin_cli::CliExt;
use tauri_plugin_log::{Target, TargetKind};

/// Serves the stdio MCP bridge an ACP agent starts for child sessions.
pub fn run_child_sessions_bridge() -> i32 {
    ai::child_sessions::bridge::run()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let context = tauri::generate_context!();
    if let Err(message) =
        dev_identifier::check(&context.config().identifier, cfg!(debug_assertions))
    {
        eprintln!("{message}");
        std::process::exit(1);
    }
    let dev_url = context.config().build.dev_url.clone();
    let builder =
        tauri::Builder::default().plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            cli::handle_second_instance(app, &argv, &cwd);
        }));
    #[cfg(debug_assertions)]
    let builder = builder.plugin(modules::dev_bridge::init(dev_url.as_ref()));
    let result = builder
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_cli::init())
        .plugin(modules::browser_pane::init(dev_url.as_ref()))
        .plugin(modules::webview_microphone::init(dev_url.as_ref()))
        .manage(PtyManager::new())
        .manage(RunManager::new())
        .manage(window::OpenFolders::default())
        .manage(modules::attention_badge::AttentionBadges::default())
        .manage(quit::WorkingAgents::default())
        .manage(modules::fs_watcher::WorkspaceWatchers::default())
        .manage(modules::theme_files::ThemeFilesWatcher::default())
        .manage(modules::parakeet::ParakeetState::default())
        .manage(modules::whisper_models::WhisperState::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri_plugin_log::Builder::default()
                .level(log::LevelFilter::Info)
                .target(Target::new(TargetKind::LogDir {
                    file_name: Some("pragma".into()),
                }))
                .build(),
        )
        .setup(|app| {
            std::panic::set_hook(Box::new(|info| {
                let location = info
                    .location()
                    .map(|loc| format!("{}:{}", loc.file(), loc.line()))
                    .unwrap_or_else(|| "unknown".to_string());
                log::error!("panic at {location}: {info}");
            }));

            // Load shell environment in the background so slow shells (e.g. PowerShell
            // on Windows with Defender/AMSI cold start) do not block Tauri setup.
            let app_data_dir = app.path().app_local_data_dir().ok();
            std::thread::spawn(move || {
                if let Err(e) = modules::env_loader::load_shell_env() {
                    log::warn!("failed to load shell environment: {e}");
                }
                if let Some(dir) = app_data_dir {
                    modules::shell_command::install_on_start(&dir);
                }
            });

            if let Err(e) = tauri::async_runtime::block_on(modules::mcp::McpManager::initialize(
                app.handle().clone(),
            )) {
                log::error!("failed to initialize MCP manager: {e}");
            }

            app.manage(tauri::async_runtime::block_on(ChildSessionServer::start(
                app.handle().clone(),
            )));
            app.manage(AcpSessionManager::new(app.handle().clone()));
            app.manage(LspManager::managed(app.handle().clone()));
            app.manage(DapManager::managed(app.handle().clone()));

            let project_path = app
                .cli()
                .matches()
                .ok()
                .and_then(|matches| cli::extract_project_path(&matches));
            app.manage(cli::CliArgs { project_path });

            #[cfg(target_os = "macos")]
            if let Some(main) = app.get_webview_window("main") {
                crate::macos_chrome::align_webview(&main);
            }

            #[cfg(target_os = "macos")]
            if let Err(e) = app_menu::init(app.handle()) {
                log::error!("failed to initialize app menu: {e}");
            }

            Ok(())
        })
        .on_menu_event(|app, event| {
            app_menu::handle_menu_event(app, event.id().as_ref());
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Destroyed = event {
                if let Some(watchers) = window.try_state::<modules::fs_watcher::WorkspaceWatchers>()
                {
                    watchers.remove_window(window.label());
                }
                if let Some(badges) =
                    window.try_state::<modules::attention_badge::AttentionBadges>()
                {
                    badges.remove_window(window.app_handle(), window.label());
                }
                if let Some(working) = window.try_state::<quit::WorkingAgents>() {
                    working.remove_window(window.label());
                }
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if quit::holds_close(window) {
                    api.prevent_close();
                }
            }
            #[cfg(target_os = "macos")]
            crate::macos_chrome::on_window_event(window, event);
        })
        .invoke_handler(tauri::generate_handler![
            modules::fonts::download_font,
            modules::fonts::import_font_file,
            modules::fonts::delete_font,
            modules::fonts::list_fonts,
            modules::theme_files::theme_files_list,
            modules::theme_files::theme_files_write,
            modules::theme_files::theme_files_delete,
            modules::theme_files::theme_files_open_folder,
            modules::theme_files::theme_files_watch,
            modules::fs::read_text_file,
            modules::fs::write_text_file,
            modules::fs::list_directory,
            modules::fs::list_directory_recursive,
            modules::fs::create_file,
            modules::fs::create_directory,
            modules::fs::rename_file,
            modules::fs::delete_file,
            modules::fs_ops::duplicate_path,
            modules::fs_ops::reveal_in_file_manager,
            modules::cli_sync::cli_sync_apply,
            modules::workspace_settings::workspace_settings_load,
            modules::workspace_settings::workspace_settings_save,
            modules::workspace_trust::workspace_trust_status,
            modules::workspace_trust::workspace_trust_change,
            modules::workspace_trust::workspace_trust_request,
            modules::file_preview::read_file_preview,
            modules::file_preview::open_with_default_app,
            modules::fs_watcher::workspace_watch,
            modules::fs_watcher::workspace_unwatch,
            modules::pty::create_pty,
            modules::pty::create_pty_command,
            modules::pty::resolve_terminal_shell,
            modules::pty::write_pty,
            modules::pty::resize_pty,
            modules::pty::kill_pty,
            modules::pty::pty_foreground_process,
            modules::git::commands::git_status,
            modules::git::worktree::git_session_repo_check,
            modules::git::worktree::git_session_worktree_create,
            modules::git::worktree::git_session_worktree_dirty,
            modules::git::session_diff::git_session_changed_files,
            modules::git::session_diff::git_session_diff_stat,
            modules::git::worktree::git_session_worktree_teardown,
            modules::git::worktree::git_session_worktree_remove,
            modules::git::worktree::git_session_branch_merged,
            modules::git::worktree::git_session_delete_branch,
            modules::git::worktree_orphans::git_session_worktree_orphans,
            modules::git::session_finish::git_session_commit_all,
            modules::git::session_finish::git_session_finish_merge,
            modules::git::session_finish::git_session_push_branch,
            modules::git::commands::git_branch_log,
            modules::git::commands::git_branches,
            modules::git::commands::git_log,
            modules::git::commands::git_log_entries,
            modules::git::commands::git_stage,
            modules::git::commands::git_unstage,
            modules::git::commands::git_discard,
            modules::git::commands::git_apply_lines,
            modules::git::commands::git_diff,
            modules::git::commands::git_diff_content,
            modules::git::commands::git_index_content,
            modules::git::commands::git_commit,
            modules::git::last_commit::git_last_commit,
            modules::git::last_commit::git_amend_commit,
            modules::git::last_commit::git_undo_last_commit,
            modules::git::commands::git_checkout_branch,
            modules::git::commands::git_create_branch,
            modules::git::commands::git_delete_branch,
            modules::git::commands::git_has_uncommitted_changes,
            modules::git::commands::git_remotes,
            modules::git::commands::git_remote_branches,
            modules::git::commands::git_fetch,
            modules::git::commands::git_pull,
            modules::git::commands::git_push,
            modules::git::commands::git_show_commit,
            modules::git::commands::git_commit_file_diff,
            modules::git::commands::git_stash_push,
            modules::git::commands::git_stash_pop,
            modules::git::commands::git_stash_apply,
            modules::git::commands::git_stash_drop,
            modules::git::commands::git_stash_list,
            modules::git::commands::git_conflict_sides,
            modules::git::commands::git_resolve_conflict,
            modules::git::commands::git_blame,
            modules::git::commands::git_smart_checkout,
            modules::git::commands::git_release_branch,
            modules::git::commands::git_commit_details,
            modules::git::commands::git_checkout_commit,
            modules::git::commands::git_create_branch_from_commit,
            modules::git::commands::git_cherry_pick_commit,
            modules::git::commands::git_revert_commit,
            modules::git::commands::git_reset_to_commit,
            modules::git::workflow::git_merge_branch,
            modules::git::workflow::git_rebase_branch,
            modules::git::workflow::git_operation_state,
            modules::git::workflow::git_continue_operation,
            modules::git::workflow::git_abort_operation,
            modules::git::workflow::git_rename_branch,
            modules::git::workflow::git_tags,
            modules::git::workflow::git_create_tag,
            modules::git::workflow::git_delete_tag,
            modules::git::workflow::git_compare_files,
            modules::git::workflow::git_compare_file_diff,
            modules::git::workflow::git_file_history,
            modules::git::github::gh_cli_status,
            modules::git::github::gh_pr_create_options,
            modules::git::github::gh_pr_current,
            modules::git::github::gh_pr_create,
            modules::git::github::gh_pr_review_comments,
            modules::git::github_checks::gh_pr_checks,
            modules::git::github_checks::gh_check_failure_log,
            modules::git::github_issues::gh_issue_list,
            modules::agent::agent_run_command,
            modules::local_history::commands::local_history_entries,
            modules::lsp::lsp_did_open,
            modules::lsp::lsp_did_change,
            modules::lsp::lsp_did_save,
            modules::lsp::lsp_check_server,
            modules::lsp::lsp_install_server,
            modules::lsp::lsp_detect_project_languages,
            modules::lsp::lsp_completion,
            modules::lsp::lsp_completion_resolve,
            modules::lsp::lsp_definition,
            modules::lsp::lsp_hover,
            modules::lsp::lsp_references,
            modules::lsp::lsp_format_document,
            modules::lsp::lsp_rename,
            modules::lsp::lsp_signature_help,
            modules::lsp::lsp_code_action,
            modules::lsp::lsp_document_symbol,
            modules::lsp::lsp_workspace_symbol,
            modules::lsp::lsp_inlay_hint,
            modules::lsp::lsp_did_close,
            modules::lsp::lsp_server_capabilities,
            modules::dap::dap_list_adapters,
            modules::dap::dap_install_adapter,
            modules::dap::dap_ensure_adapter,
            modules::dap::dap_start,
            modules::dap::dap_stop,
            modules::dap::dap_set_breakpoints,
            modules::dap::dap_continue,
            modules::dap::dap_pause,
            modules::dap::dap_next,
            modules::dap::dap_step_in,
            modules::dap::dap_step_out,
            modules::dap::dap_stack_trace,
            modules::dap::dap_scopes,
            modules::dap::dap_variables,
            modules::dap::dap_evaluate,
            modules::dap::dap_set_exception_breakpoints,
            modules::dap::dap_exception_support,
            modules::dap::dap_exception_info,
            modules::dap::test_target::dap_test_config,
            modules::dap::file_target::dap_file_config,
            modules::dap::dap_list_processes,
            modules::mcp::mcp_load_config,
            modules::mcp::mcp_save_config,
            modules::mcp::secrets::mcp_set_secret,
            modules::mcp::share::mcp_share_server,
            modules::mcp::secrets::mcp_missing_secrets,
            modules::mcp::mcp_list_servers,
            modules::mcp::mcp_start_server,
            modules::mcp::mcp_stop_server,
            modules::mcp::mcp_restart_server,
            modules::mcp::mcp_list_tools,
            modules::mcp::mcp_call_tool,
            modules::mcp::mcp_oauth_authorize,
            modules::mcp::mcp_oauth_sign_out,
            modules::mcp::mcp_oauth_status,
            modules::mcp::import::mcp_import_candidates,
            modules::mcp::resources::mcp_list_resources,
            modules::mcp::resources::mcp_read_resource,
            modules::mcp::resources::mcp_list_prompts,
            modules::mcp::resources::mcp_get_prompt,
            modules::local_history::commands::local_history_diff,
            modules::local_history::commands::local_history_restore,
            modules::local_history::commands::local_history_snapshot,
            modules::workspace::workspace_save,
            modules::workspace::workspace_load,
            modules::app_state::get_onboarding_completed,
            modules::app_state::set_onboarding_completed,
            modules::attention_badge::set_attention_badge,
            modules::microphone_permission::microphone_permission,
            modules::microphone_permission::request_microphone_permission,
            modules::microphone_permission::open_microphone_settings,
            modules::notification_permission::notification_permission,
            modules::notification_permission::request_notification_permission,
            modules::notification_permission::open_notification_settings,
            modules::run::run_list_configs,
            modules::run::run_detect_configs,
            modules::run::run_launch_configs,
            modules::run::server_commands::run_server_commands,
            modules::run::run_save_configs,
            modules::run::check_port_in_use,
            modules::run::kill_process_by_port,
            modules::preview_server::live::live_server_list,
            modules::preview_server::live::live_server_start,
            modules::preview_server::live::live_server_stop,
            modules::preview_server::preview_document,
            modules::preview_server::preview_url,
            modules::run::run_start,
            modules::run::run_stop,
            modules::run::run_write,
            modules::run::run_resize,
            modules::run::run_output_snapshot,
            modules::run::run_usage,
            modules::stt::stt_status,
            modules::stt::stt_download,
            modules::stt::stt_cancel_download,
            modules::stt::stt_remove,
            modules::stt::stt_transcribe,
            modules::parakeet::parakeet_status,
            modules::parakeet::parakeet_download,
            modules::parakeet::parakeet_cancel_download,
            modules::parakeet::parakeet_remove,
            modules::parakeet::parakeet_transcribe,
            modules::voice_access::voice_input_available,
            modules::voice_hardware::voice_system_memory,
            modules::extensions::extension_list,
            modules::extensions::extension_read_main,
            modules::extensions::extension_read_asset,
            modules::extensions::extension_install_from_path,
            modules::extensions::extension_remove,
            modules::extensions::extension_open_folder,
            modules::extensions::workspace::extension_workspace_read_file,
            modules::extensions::workspace::extension_workspace_write_file,
            modules::extensions::workspace::extension_workspace_list,
            commands::ai::ai_store_key,
            commands::ai::ai_key_status,
            commands::ai::ai_delete_key,
            commands::ai::ai_chat,
            commands::ai::ai_chat_stream,
            commands::ai::cancel_ai_chat_stream,
            commands::ai::ai_test_connection,
            commands::ai::ai_list_models,
            commands::chat_storage::ai_load_sessions,
            commands::agents::agents_load,
            commands::agents::agents_project_memory_load,
            commands::agents::agents_project_memory_save,
            commands::agents::agents_save,
            commands::tasks::tasks_load,
            commands::tasks::tasks_save,
            commands::chat_storage::ai_load_session_messages,
            commands::chat_storage::ai_save_session,
            commands::chat_storage::ai_save_session_messages,
            commands::chat_storage::ai_delete_session,
            commands::work_environments::ai_load_environments,
            commands::work_environments::ai_save_environment,
            commands::work_environments::ai_delete_environment,
            commands::chat_search::ai_search_sessions,
            commands::ai::ai_inline_completion,
            commands::ai::ai_inline_edit,
            commands::ai::ai_next_edit,
            commands::ai::ai_terminal_suggestion,
            commands::ai::ai_generate_chat_title,
            commands::ai::copilot_start_device_login,
            commands::ai::copilot_poll_device_login,
            commands::ai::copilot_auth_status,
            commands::ai::copilot_logout,
            commands::ai::open_external_url,
            commands::browser_frame::address_shows_page,
            commands::browser_frame::browser_frame_policy,
            commands::context::read_chat_context,
            commands::cli::cli_list_manifests,
            commands::cli_accounts::cli_accounts_list,
            commands::claude_mcp::claude_mcp_missing,
            commands::claude_brief::claude_session_summary,
            commands::claude_resume::claude_session_exists,
            commands::claude_resume::claude_session_share,
            commands::folder_states::folder_states,
            commands::gemini_resume::gemini_session_exists,
            commands::cli::cli_check_all_statuses,
            commands::cli::cli_install,
            commands::cli::cli_start_login,
            commands::cli::cli_logout,
            commands::cli::cli_chat_stream,
            commands::cli::cli_acp_chat_stream,
            ai::child_sessions::cli_config::child_session_mcp_config,
            ai::child_sessions::server::child_session_spawn_reply,
            modules::browser_pane::snapshot::browser_pane_snapshot,
            modules::browser_pane::native::browser_webview_show,
            modules::browser_pane::native::browser_webview_place,
            modules::browser_pane::native::browser_webview_close,
            ai::child_sessions::server::extension_tools_sync,
            commands::cli::cli_acp_cancel,
            commands::cli::cli_acp_approve,
            commands::acp_config::cli_acp_session_config,
            commands::acp_config::cli_acp_set_config_option,
            commands::acp_config::cli_acp_accepts_images,
            commands::acp_config::cli_acp_session_info,
            commands::acp_config::cli_acp_open_session,
            commands::acp_config::cli_acp_stop_session,
            commands::acp_config::cli_acp_sign_in,
            commands::acp_config::cli_acp_sign_in_methods,
            commands::acp_terminals::cli_acp_terminal_output,
            commands::acp_terminals::cli_acp_stop_terminal,
            commands::subscription_usage::subscription_usage_read,
            commands::subscription_usage::subscription_usage_refresh,
            commands::image_files::read_image_file,
            commands::database::database_connect,
            commands::database::database_disconnect,
            commands::database::database_set_password,
            commands::database::database_test,
            commands::database::database_schemas,
            commands::database::database_table_details,
            commands::database::database_rows,
            commands::database::database_count,
            commands::database::database_preview_changes,
            commands::database::database_apply_changes,
            commands::database::database_value,
            commands::database::database_run,
            commands::database::database_read,
            commands::database::database_export_table,
            commands::database::database_export_query,
            commands::database::database_csv_preview,
            commands::database::database_import_csv,
            commands::database::database_cancel,
            commands::database::database_close_console,
            commands::database::database_find_files,
            commands::database::database_find_servers,
            commands::database::database_adopt_password,
            commands::docker::docker_list_containers,
            commands::docker_logs::docker_container_logs,
            commands::docker::docker_start_container,
            commands::docker::docker_stop_container,
            commands::docker::docker_restart_container,
            commands::docker::docker_runtime_info,
            commands::docker_runtimes::docker_start_runtime,
            commands::docker_details::docker_container_stats,
            commands::docker_details::docker_inspect_container,
            commands::docker_compose_service::docker_compose_services,
            commands::docker_compose_service::docker_compose_service,
            commands::docker_resources::docker_list_images,
            commands::docker_resources::docker_list_volumes,
            commands::docker_resources::docker_list_networks,
            commands::docker_resources::docker_remove_resource,
            commands::docker_resources::docker_prune,
            commands::docker::docker_compose_up,
            commands::docker::docker_compose_down,
            commands::docker::docker_compose_build,
            commands::docker::docker_compose_restart,
            commands::docker::docker_compose_up_build,
            commands::perf::memory_stats,
            commands::search::search_workspace,
            commands::search::cancel_workspace_search,
            commands::search::replace_workspace,
            commands::search::glob_workspace,
            commands::search::list_workspace_files,
            commands::search::quick_open_refresh,
            commands::search::quick_open_search,
            commands::search::list_workspace_dir,
            commands::web_fetch::fetch_url_text,
            cli::get_cli_project_path,
            quit::set_working_agents,
            window::set_window_header_height,
            window::update_window_folder,
            window_buttons::window_button_layout,
            app_menu::macos_menu_set_recent,
            app_menu::macos_menu_set_run_tasks,
            app_menu::macos_menu_set_enabled,
            app_menu::macos_menu_set_checked,
            app_menu::macos_menu_set_shortcuts,
        ])
        .build(context);

    match result {
        Ok(app) => {
            app.run(|app_handle, event| {
                // Quitting on macOS only reports the exit; closing the last window asks for it first.
                if let tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit = event {
                    shutdown::stop_children(app_handle);
                }
            });
        }
        Err(e) => {
            log::error!("failed to build application: {e}");
        }
    }
}
