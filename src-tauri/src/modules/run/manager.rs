use std::collections::HashMap;
use std::io::Write;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use portable_pty::MasterPty;

use super::job::ProcessJob;
use super::output_log::OutputLogs;
use super::process::kill_process_tree;

/// The PTY a process runs in: input goes to its writer, the view's size to its master.
pub(super) struct RunTerminal {
    pub(super) master: Box<dyn MasterPty + Send>,
    pub(super) writer: Box<dyn Write + Send>,
}

pub(super) struct RunInstance {
    pub(super) pgid: i32,
    pub(super) stop_requested: Arc<AtomicBool>,
    pub(super) terminal: Option<Arc<Mutex<RunTerminal>>>,
    /// The Windows job holding the process tree; `None` where the job could not be made.
    pub(super) job: Option<ProcessJob>,
}

impl RunInstance {
    /// Ends the process and everything it started.
    pub(super) fn kill(&self) {
        if let Some(job) = &self.job {
            job.terminate();
        }
        kill_process_tree(self.pgid, self.foreground_group());
    }

    /// The process group in the PTY's foreground, which an interactive shell gives the command.
    #[cfg(unix)]
    pub(super) fn foreground_group(&self) -> Option<i32> {
        let terminal = self.terminal.as_ref()?;
        let terminal = terminal.lock().ok()?;
        terminal.master.process_group_leader()
    }

    #[cfg(not(unix))]
    pub(super) fn foreground_group(&self) -> Option<i32> {
        None
    }
}

pub struct RunManager {
    pub(super) processes: Mutex<HashMap<String, RunInstance>>,
    pub(super) output: Mutex<OutputLogs>,
    /// Kept between usage reads, since CPU use is measured from one refresh to the next.
    pub(super) usage: Mutex<Option<sysinfo::System>>,
}

impl Default for RunManager {
    fn default() -> Self {
        Self::new()
    }
}

impl RunManager {
    pub fn new() -> Self {
        Self {
            processes: Mutex::new(HashMap::new()),
            output: Mutex::new(OutputLogs::default()),
            usage: Mutex::new(None),
        }
    }

    pub fn stop_all(&self) {
        let processes = self.processes.lock().unwrap_or_else(|e| e.into_inner());
        for instance in processes.values() {
            instance.stop_requested.store(true, Ordering::SeqCst);
            instance.kill();
        }
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::process::CommandExt;
    use std::process::Command;

    #[test]
    fn stop_all_with_no_processes_is_a_no_op() {
        RunManager::default().stop_all();
    }

    #[test]
    fn stop_all_marks_and_kills_every_process_group() {
        let manager = RunManager::new();
        let mut children = Vec::new();
        let mut flags = Vec::new();
        for name in ["first", "second"] {
            let child = Command::new("sleep")
                .arg("30")
                .process_group(0)
                .spawn()
                .unwrap();
            let stop_requested = Arc::new(AtomicBool::new(false));
            manager.processes.lock().unwrap().insert(
                name.to_string(),
                RunInstance {
                    pgid: child.id() as i32,
                    stop_requested: Arc::clone(&stop_requested),
                    terminal: None,
                    job: None,
                },
            );
            children.push(child);
            flags.push(stop_requested);
        }

        manager.stop_all();

        for flag in flags {
            assert!(flag.load(Ordering::SeqCst));
        }
        for mut child in children {
            assert!(!child.wait().unwrap().success());
        }
    }
}
