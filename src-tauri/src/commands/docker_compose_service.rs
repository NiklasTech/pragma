//! Docker Compose for one service of the project's compose file.

use serde::Deserialize;

use super::docker::{run_compose, runtime_info};

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ServiceAction {
    Up,
    Restart,
    /// Stops and removes the service's containers, like `down` for one service.
    Down,
}

impl ServiceAction {
    fn compose_args(self) -> (&'static str, &'static [&'static str]) {
        match self {
            ServiceAction::Up => ("up", &["-d"]),
            ServiceAction::Restart => ("restart", &[]),
            ServiceAction::Down => ("rm", &["--stop", "--force"]),
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComposeServicesRequest {
    pub workspace_root: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComposeServiceRequest {
    pub workspace_root: String,
    pub service: String,
    pub action: ServiceAction,
}

/// Compose service names: letters, digits, `.`, `_` and `-`, and never an option.
fn valid_service(service: &str) -> bool {
    !service.is_empty()
        && service.len() <= 128
        && !service.starts_with('-')
        && service
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-'))
}

fn service_names(output: &str) -> Vec<String> {
    output
        .lines()
        .map(str::trim)
        .filter(|line| valid_service(line))
        .map(str::to_string)
        .collect()
}

/// The services the project's compose file defines, in its order.
#[tauri::command]
pub async fn docker_compose_services(req: ComposeServicesRequest) -> Result<Vec<String>, String> {
    let info = runtime_info(Some(req.workspace_root.clone())).await?;
    if info.compose_file.is_none() {
        return Ok(Vec::new());
    }
    let output = run_compose(
        &req.workspace_root,
        &info.binary_path,
        "config",
        &["--services"],
    )?;
    Ok(service_names(&output))
}

#[tauri::command]
pub async fn docker_compose_service(req: ComposeServiceRequest) -> Result<String, String> {
    if !valid_service(&req.service) {
        return Err("A compose service name is required.".to_string());
    }
    let info = runtime_info(Some(req.workspace_root.clone())).await?;
    if !info.available {
        return Err("Docker/Podman is not available".to_string());
    }
    let (action, flags) = req.action.compose_args();
    let mut args: Vec<&str> = flags.to_vec();
    args.push(&req.service);
    run_compose(&req.workspace_root, &info.binary_path, action, &args)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn service_names_skip_blank_lines_and_warnings() {
        let output = "db\nweb\n\nWARN[0000] the attribute `version` is obsolete\napi-v2\n";
        assert_eq!(service_names(output), ["db", "web", "api-v2"]);
    }

    #[test]
    fn service_names_cannot_be_options_or_paths() {
        assert!(valid_service("web_1.a-b"));
        assert!(!valid_service("--all"));
        assert!(!valid_service("../x"));
        assert!(!valid_service(""));
    }

    #[test]
    fn down_removes_only_the_one_service() {
        assert_eq!(
            ServiceAction::Down.compose_args(),
            ("rm", &["--stop", "--force"][..])
        );
        assert_eq!(ServiceAction::Up.compose_args(), ("up", &["-d"][..]));
    }
}
