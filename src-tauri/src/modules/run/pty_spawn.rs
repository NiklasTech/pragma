//! Starts a run configuration the way a terminal tab would: through the user's shell, in a PTY.
//! The shell gives `&&`, pipes, `$VAR`, aliases and version managers; the PTY gives colors, live
//! output and a place to answer prompts.

use std::collections::HashMap;
use std::io::{Read, Write};

use portable_pty::{Child, CommandBuilder, MasterPty, NativePtySystem, PtySize, PtySystem};
use tauri::AppHandle;

use crate::modules::pty_utf8::Utf8StreamDecoder;

use super::process::emit_output;
use super::types::RunConfig;

const DEFAULT_SIZE: PtySize = PtySize {
    rows: 30,
    cols: 120,
    pixel_width: 0,
    pixel_height: 0,
};

pub(super) struct RunPty {
    pub(super) child: Box<dyn Child + Send + Sync>,
    pub(super) master: Box<dyn MasterPty + Send>,
    pub(super) writer: Box<dyn Write + Send>,
    pub(super) reader: Box<dyn Read + Send>,
    /// The shell's pid, which also leads its process group and session.
    pub(super) pid: i32,
}

/// The shell and its arguments that run `command`.
pub(super) fn shell_invocation(shell: &str, command: &str) -> (String, Vec<String>) {
    let name = shell
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase();
    let args: Vec<&str> = match name.as_str() {
        "pwsh.exe" | "powershell.exe" | "pwsh" => vec!["-NoLogo", "-NoProfile", "-Command"],
        "cmd.exe" | "cmd" => vec!["/d", "/s", "/c"],
        // An interactive login shell reads the same files as a terminal tab: PATH, aliases, nvm.
        "zsh" | "bash" | "fish" => vec!["-l", "-i", "-c"],
        _ => vec!["-c"],
    };
    let mut args: Vec<String> = args.into_iter().map(str::to_string).collect();
    args.push(command.to_string());
    (shell.to_string(), args)
}

pub(super) fn spawn(
    config: &RunConfig,
    cwd: &str,
    env: &HashMap<String, String>,
) -> Result<RunPty, String> {
    spawn_with_shell(&crate::modules::pty::default_shell(), config, cwd, env)
}

fn spawn_with_shell(
    shell: &str,
    config: &RunConfig,
    cwd: &str,
    env: &HashMap<String, String>,
) -> Result<RunPty, String> {
    let (program, args) = shell_invocation(shell, config.command.trim());

    let pair = NativePtySystem::default()
        .openpty(DEFAULT_SIZE)
        .map_err(|e| format!("Failed to open a terminal for the process: {e}"))?;

    let mut cmd = CommandBuilder::new(&program);
    cmd.args(&args);
    cmd.cwd(cwd);
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    for (key, value) in env {
        cmd.env(key, value);
    }

    let child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|e| format!("Failed to start {program}: {e}"))?;
    drop(pair.slave);

    let pid = child
        .process_id()
        .and_then(|pid| i32::try_from(pid).ok())
        .ok_or("The process has no pid")?;
    let reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;

    Ok(RunPty {
        child,
        master: pair.master,
        writer,
        reader,
        pid,
    })
}

/// Forwards the PTY's output until the process closes it.
pub(super) fn spawn_reader(app: AppHandle, process_id: String, mut reader: Box<dyn Read + Send>) {
    std::thread::spawn(move || {
        let mut decoder = Utf8StreamDecoder::default();
        let mut buf = vec![0u8; 8192];
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    let data = decoder.decode(&buf[..n]);
                    if !data.is_empty() {
                        emit_output(&app, &process_id, data);
                    }
                }
            }
        }
        let rest = decoder.finish();
        if !rest.is_empty() {
            emit_output(&app, &process_id, rest);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unix_shells_run_the_command_as_an_interactive_login_shell() {
        let (program, args) = shell_invocation("/bin/zsh", "pnpm dev && echo done");
        assert_eq!(program, "/bin/zsh");
        assert_eq!(args, ["-l", "-i", "-c", "pnpm dev && echo done"]);
        assert_eq!(shell_invocation("/bin/sh", "make").1, ["-c", "make"]);
    }

    #[cfg(unix)]
    #[test]
    fn a_command_line_runs_through_the_shell_with_a_terminal() {
        let config: RunConfig = serde_json::from_value(serde_json::json!({
            "name": "test",
            "command": "echo one && printf 'two\\n' | tr a-z A-Z; test -t 1 && echo tty; echo $PRAGMA_RUN_TEST",
            "cwd": null,
            "env": { "PRAGMA_RUN_TEST": "env-ok" },
        }))
        .unwrap();
        let pty = spawn_with_shell("/bin/sh", &config, "/", &config.env).unwrap();
        let mut reader = pty.reader;
        // macOS lets the process exit only once its output is read.
        let read = std::thread::spawn(move || {
            let mut bytes = Vec::new();
            let mut buf = [0u8; 1024];
            while let Ok(n @ 1..) = reader.read(&mut buf) {
                bytes.extend_from_slice(&buf[..n]);
            }
            String::from_utf8_lossy(&bytes).into_owned()
        });
        let mut child = pty.child;
        let status = child.wait().unwrap();
        drop(pty.writer);
        drop(pty.master);
        let output = read.join().unwrap();

        assert!(status.success());
        let lines: Vec<&str> = output.lines().map(str::trim_end).collect();
        assert_eq!(lines, ["one", "TWO", "tty", "env-ok"]);
    }

    #[cfg(unix)]
    #[test]
    fn stopping_ends_the_command_an_interactive_shell_started() {
        let config: RunConfig = serde_json::from_value(serde_json::json!({
            "name": "test",
            "command": "sleep 300 && echo done",
            "cwd": null,
        }))
        .unwrap();
        let pty = spawn_with_shell("/bin/bash", &config, "/", &config.env).unwrap();
        let mut reader = pty.reader;
        std::thread::spawn(move || {
            let mut buf = [0u8; 1024];
            while let Ok(1..) = reader.read(&mut buf) {}
        });
        let mut foreground = None;
        for _ in 0..100 {
            foreground = pty
                .master
                .process_group_leader()
                .filter(|group| *group != pty.pid);
            if foreground.is_some() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        let foreground = foreground.expect("bash runs the command in its own group");

        super::super::process::kill_process_tree(pty.pid, Some(foreground));
        let mut child = pty.child;
        child.wait().unwrap();

        // SAFETY: only asks whether the group still exists.
        let alive = unsafe { libc::killpg(foreground, 0) } == 0;
        assert!(!alive, "the command's group was not stopped");
    }

    #[test]
    fn windows_shells_get_their_own_flags() {
        let (_, pwsh) = shell_invocation(r"C:\Program Files\PowerShell\7\pwsh.exe", "npm test");
        assert_eq!(pwsh, ["-NoLogo", "-NoProfile", "-Command", "npm test"]);
        let (_, cmd) = shell_invocation(r"C:\Windows\System32\cmd.exe", "npm test");
        assert_eq!(cmd, ["/d", "/s", "/c", "npm test"]);
    }
}
