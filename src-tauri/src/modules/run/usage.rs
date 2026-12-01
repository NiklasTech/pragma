//! CPU and memory of each running process, summed over everything it started: a dev server's
//! shell, the package manager and the server under it.

use std::collections::HashMap;

use serde::Serialize;
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};
use tauri::State;

use super::manager::RunManager;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RunUsage {
    pub process_id: String,
    /// Percent of one core, summed over the tree; above 100 when several cores are busy.
    pub cpu_percent: f32,
    pub memory_bytes: u64,
}

/// One process of the system: its parent and what it uses.
#[derive(Debug, Clone, Copy)]
pub(super) struct ProcessSample {
    pub(super) parent: Option<u32>,
    pub(super) cpu: f32,
    pub(super) memory: u64,
}

/// What a process and all its descendants use together.
pub(super) fn tree_usage(samples: &HashMap<u32, ProcessSample>, root: u32) -> (f32, u64) {
    let mut children: HashMap<u32, Vec<u32>> = HashMap::new();
    for (pid, sample) in samples {
        if let Some(parent) = sample.parent {
            children.entry(parent).or_default().push(*pid);
        }
    }
    let (mut cpu, mut memory) = (0.0, 0);
    let mut stack = vec![root];
    let mut seen = std::collections::HashSet::new();
    while let Some(pid) = stack.pop() {
        if !seen.insert(pid) {
            continue;
        }
        if let Some(sample) = samples.get(&pid) {
            cpu += sample.cpu;
            memory += sample.memory;
        }
        if let Some(kids) = children.get(&pid) {
            stack.extend(kids);
        }
    }
    (cpu, memory)
}

/// CPU and memory of every running process. CPU is measured since the previous call, so the
/// first call after a start reports 0 %.
#[tauri::command(async)]
pub fn run_usage(state: State<'_, RunManager>) -> Result<Vec<RunUsage>, String> {
    let roots: Vec<(String, u32)> = {
        let processes = state.processes.lock().map_err(|e| e.to_string())?;
        processes
            .iter()
            .filter_map(|(id, instance)| Some((id.clone(), u32::try_from(instance.pgid).ok()?)))
            .collect()
    };
    if roots.is_empty() {
        return Ok(Vec::new());
    }

    let mut system = state.usage.lock().map_err(|e| e.to_string())?;
    if system.is_none() {
        *system = Some(System::new().map_err(|e| format!("Cannot read processes: {e}"))?);
    }
    let Some(system) = system.as_mut() else {
        return Ok(Vec::new());
    };
    system.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing().with_cpu().with_memory(),
    );
    let samples: HashMap<u32, ProcessSample> = system
        .processes()
        .iter()
        .map(|(pid, process)| {
            (
                pid.as_u32(),
                ProcessSample {
                    parent: process.parent().map(Pid::as_u32),
                    cpu: process.cpu_usage(),
                    memory: process.memory(),
                },
            )
        })
        .collect();

    Ok(roots
        .into_iter()
        .map(|(process_id, root)| {
            let (cpu_percent, memory_bytes) = tree_usage(&samples, root);
            RunUsage {
                process_id,
                cpu_percent,
                memory_bytes,
            }
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(parent: Option<u32>, cpu: f32, memory: u64) -> ProcessSample {
        ProcessSample {
            parent,
            cpu,
            memory,
        }
    }

    #[test]
    fn sums_the_process_and_its_descendants_only() {
        let samples = HashMap::from([
            (1, sample(None, 1.0, 10)),
            (10, sample(Some(1), 2.0, 100)),
            (11, sample(Some(10), 30.0, 1_000)),
            (12, sample(Some(11), 5.5, 500)),
            (20, sample(Some(1), 50.0, 9_999)),
        ]);
        assert_eq!(tree_usage(&samples, 10), (37.5, 1_600));
        assert_eq!(tree_usage(&samples, 12), (5.5, 500));
    }

    #[test]
    fn a_gone_process_uses_nothing_and_cycles_end() {
        let samples = HashMap::from([(5, sample(Some(6), 1.0, 1)), (6, sample(Some(5), 1.0, 1))]);
        assert_eq!(tree_usage(&samples, 99), (0.0, 0));
        assert_eq!(tree_usage(&samples, 5), (2.0, 2));
    }
}
