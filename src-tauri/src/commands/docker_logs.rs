//! The end of a container's log as text, for agents that read it through Pragma's tools.

use bollard::query_parameters::LogsOptionsBuilder;
use futures_util::StreamExt;
use serde::Deserialize;

use super::docker_endpoint;

const MAX_LINES: u32 = 2000;

#[derive(Debug, Deserialize)]
pub struct ContainerLogsRequest {
    pub id: String,
    pub lines: u32,
    #[serde(default)]
    pub timestamps: bool,
}

/// Keeps the container id or name to the characters Docker allows.
fn valid_container(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-'))
}

#[tauri::command]
pub async fn docker_container_logs(req: ContainerLogsRequest) -> Result<String, String> {
    if !valid_container(&req.id) {
        return Err("A container id or name is required.".to_string());
    }
    let lines = req.lines.clamp(1, MAX_LINES).to_string();
    let (docker, _) = docker_endpoint::connect().await?;
    let options = LogsOptionsBuilder::default()
        .stdout(true)
        .stderr(true)
        .tail(&lines)
        .timestamps(req.timestamps)
        .build();
    let mut stream = docker.logs(&req.id, Some(options));
    let mut text = String::new();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| format!("Failed to read the container's log: {e}"))?;
        text.push_str(&String::from_utf8_lossy(&chunk.into_bytes()));
    }
    Ok(text)
}

#[cfg(test)]
mod tests {
    use super::valid_container;

    #[test]
    fn takes_ids_and_names_only() {
        assert!(valid_container("3f2a9c"));
        assert!(valid_container("web-1.db_main"));
        assert!(!valid_container(""));
        assert!(!valid_container("../etc"));
        assert!(!valid_container("a b"));
    }
}
