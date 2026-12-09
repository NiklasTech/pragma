//! What a container is doing: CPU and memory like `docker stats`, and its full inspect data.

use bollard::models::{ContainerCpuStats, ContainerMemoryStats, ContainerStatsResponse};
use bollard::query_parameters::{InspectContainerOptions, StatsOptionsBuilder};
use futures_util::{future::join_all, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::docker_endpoint;

/// More than this and the view would wait on the engine for too long.
const MAX_STATS: usize = 50;

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct ContainerStats {
    pub id: String,
    pub cpu_percent: f64,
    pub memory_used: u64,
    pub memory_limit: u64,
}

#[derive(Debug, Deserialize)]
pub struct StatsRequest {
    pub ids: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub struct InspectRequest {
    pub id: String,
}

fn total(stats: Option<&ContainerCpuStats>) -> (u64, u64) {
    let usage = stats
        .and_then(|s| s.cpu_usage.as_ref())
        .and_then(|u| u.total_usage)
        .unwrap_or(0);
    let system = stats.and_then(|s| s.system_cpu_usage).unwrap_or(0);
    (usage, system)
}

/// CPU use since the previous sample, where 100% is one full core, as `docker stats` shows it.
fn cpu_percent(stats: &ContainerStatsResponse) -> f64 {
    let (usage, system) = total(stats.cpu_stats.as_ref());
    let (pre_usage, pre_system) = total(stats.precpu_stats.as_ref());
    // A one-shot sample has no previous one to measure against.
    if pre_system == 0 {
        return 0.0;
    }
    let cpu_delta = usage.saturating_sub(pre_usage) as f64;
    let system_delta = system.saturating_sub(pre_system) as f64;
    if cpu_delta <= 0.0 || system_delta <= 0.0 {
        return 0.0;
    }
    let cpus = stats
        .cpu_stats
        .as_ref()
        .and_then(|s| s.online_cpus)
        .filter(|cpus| *cpus > 0)
        .unwrap_or(1);
    cpu_delta / system_delta * f64::from(cpus) * 100.0
}

/// Memory in use without the page cache, as `docker stats` counts it on cgroup v1 and v2.
fn memory_used(memory: &ContainerMemoryStats) -> u64 {
    let usage = memory.usage.unwrap_or(0);
    let cache = memory
        .stats
        .as_ref()
        .and_then(|stats| {
            stats
                .get("inactive_file")
                .or_else(|| stats.get("total_inactive_file"))
        })
        .copied()
        .unwrap_or(0);
    usage.saturating_sub(cache)
}

fn container_stats(id: &str, stats: &ContainerStatsResponse) -> ContainerStats {
    let memory = stats.memory_stats.as_ref();
    ContainerStats {
        id: id.to_string(),
        cpu_percent: cpu_percent(stats),
        memory_used: memory.map(memory_used).unwrap_or(0),
        memory_limit: memory.and_then(|m| m.limit).unwrap_or(0),
    }
}

fn valid_container(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-'))
}

/// One sample per running container; the engine waits about a second to measure CPU.
#[tauri::command]
pub async fn docker_container_stats(req: StatsRequest) -> Result<Vec<ContainerStats>, String> {
    if req.ids.len() > MAX_STATS || !req.ids.iter().all(|id| valid_container(id)) {
        return Err(format!("Up to {MAX_STATS} container ids are required."));
    }
    let (docker, _) = docker_endpoint::connect().await?;
    let samples = req.ids.iter().map(|id| {
        let docker = docker.clone();
        async move {
            let options = StatsOptionsBuilder::default().stream(false).build();
            let sample = docker.stats(id, Some(options)).next().await?.ok()?;
            Some(container_stats(id, &sample))
        }
    });
    Ok(join_all(samples).await.into_iter().flatten().collect())
}

/// Everything the engine knows about a container, as `docker inspect` prints it.
#[tauri::command]
pub async fn docker_inspect_container(req: InspectRequest) -> Result<Value, String> {
    if !valid_container(&req.id) {
        return Err("A container id or name is required.".to_string());
    }
    let (docker, _) = docker_endpoint::connect().await?;
    let inspect = docker
        .inspect_container(&req.id, None::<InspectContainerOptions>)
        .await
        .map_err(|e| format!("Failed to inspect the container: {e}"))?;
    serde_json::to_value(inspect).map_err(|e| format!("Failed to read the container: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use bollard::models::ContainerCpuUsage;
    use std::collections::HashMap;

    fn cpu(total: u64, system: u64, cpus: u32) -> ContainerCpuStats {
        ContainerCpuStats {
            cpu_usage: Some(ContainerCpuUsage {
                total_usage: Some(total),
                ..ContainerCpuUsage::default()
            }),
            system_cpu_usage: Some(system),
            online_cpus: Some(cpus),
            ..ContainerCpuStats::default()
        }
    }

    #[test]
    fn cpu_is_measured_against_the_previous_sample() {
        let stats = ContainerStatsResponse {
            cpu_stats: Some(cpu(300, 2_000, 4)),
            precpu_stats: Some(cpu(100, 1_000, 4)),
            ..ContainerStatsResponse::default()
        };
        // 200 of 1000 system ticks on 4 cores: 80% of one core.
        assert!((cpu_percent(&stats) - 80.0).abs() < 1e-9);
    }

    #[test]
    fn a_sample_without_a_previous_one_reads_as_idle() {
        let stats = ContainerStatsResponse {
            cpu_stats: Some(cpu(300, 2_000, 4)),
            ..ContainerStatsResponse::default()
        };
        assert_eq!(cpu_percent(&stats), 0.0);
    }

    #[test]
    fn memory_leaves_out_the_page_cache() {
        let memory = |key: &str| ContainerMemoryStats {
            usage: Some(1_000),
            limit: Some(8_000),
            stats: Some(HashMap::from([(key.to_string(), 300)])),
            ..ContainerMemoryStats::default()
        };
        assert_eq!(memory_used(&memory("inactive_file")), 700);
        assert_eq!(memory_used(&memory("total_inactive_file")), 700);
        assert_eq!(memory_used(&memory("other")), 1_000);

        let stats = container_stats(
            "db",
            &ContainerStatsResponse {
                memory_stats: Some(memory("inactive_file")),
                ..ContainerStatsResponse::default()
            },
        );
        assert_eq!((stats.memory_used, stats.memory_limit), (700, 8_000));
    }

    #[test]
    fn only_container_ids_and_names_are_taken() {
        assert!(valid_container("app-db-1"));
        assert!(!valid_container("../x"));
        assert!(!valid_container(""));
    }
}
