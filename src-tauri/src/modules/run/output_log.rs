//! The recent output of each process, so a run tab opened late (or a quick task that ended before
//! its tab listened) still shows everything. Every chunk gets a sequence number; a tab replays the
//! log up to one number and then takes only live chunks after it.

use std::collections::{HashMap, VecDeque};

use serde::Serialize;

const MAX_BYTES_PER_PROCESS: usize = 256 * 1024;
const MAX_PROCESSES: usize = 64;

#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
pub struct OutputSnapshot {
    pub data: String,
    /// The number of the last chunk in `data`; live chunks after it are new.
    pub seq: u64,
}

#[derive(Default)]
pub(super) struct OutputLogs {
    logs: HashMap<String, OutputSnapshot>,
    order: VecDeque<String>,
}

impl OutputLogs {
    /// Adds a chunk and returns its sequence number.
    pub(super) fn append(&mut self, process_id: &str, chunk: &str) -> u64 {
        if !self.logs.contains_key(process_id) {
            self.order.push_back(process_id.to_string());
            while self.order.len() > MAX_PROCESSES {
                if let Some(oldest) = self.order.pop_front() {
                    self.logs.remove(&oldest);
                }
            }
        }
        let log = self.logs.entry(process_id.to_string()).or_default();
        log.seq += 1;
        log.data.push_str(chunk);
        if log.data.len() > MAX_BYTES_PER_PROCESS {
            let mut cut = log.data.len() - MAX_BYTES_PER_PROCESS;
            while !log.data.is_char_boundary(cut) {
                cut += 1;
            }
            log.data.drain(..cut);
        }
        log.seq
    }

    pub(super) fn snapshot(&self, process_id: &str) -> OutputSnapshot {
        self.logs.get(process_id).cloned().unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chunks_are_numbered_and_kept_per_process() {
        let mut logs = OutputLogs::default();
        assert_eq!(logs.append("a", "one\r\n"), 1);
        assert_eq!(logs.append("b", "other"), 1);
        assert_eq!(logs.append("a", "two"), 2);

        assert_eq!(
            logs.snapshot("a"),
            OutputSnapshot {
                data: "one\r\ntwo".to_string(),
                seq: 2
            }
        );
        assert_eq!(logs.snapshot("missing"), OutputSnapshot::default());
    }

    #[test]
    fn a_long_log_keeps_its_end_on_a_char_boundary() {
        let mut logs = OutputLogs::default();
        logs.append("a", &"x".repeat(MAX_BYTES_PER_PROCESS - 1));
        logs.append("a", "äend");

        let data = logs.snapshot("a").data;
        assert!(data.len() <= MAX_BYTES_PER_PROCESS);
        assert!(data.ends_with("äend"));
    }

    #[test]
    fn the_oldest_process_log_goes_first() {
        let mut logs = OutputLogs::default();
        for i in 0..=MAX_PROCESSES {
            logs.append(&i.to_string(), "out");
        }
        assert_eq!(logs.snapshot("0"), OutputSnapshot::default());
        assert_eq!(logs.snapshot(&MAX_PROCESSES.to_string()).seq, 1);
    }
}
