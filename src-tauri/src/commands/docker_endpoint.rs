//! Finds the container engine the way the `docker` CLI does: `DOCKER_HOST`, then the current
//! Docker context, then the sockets of the common runtimes (Docker Desktop, OrbStack, Colima,
//! Rancher Desktop, rootless Docker, Podman). The first one that answers a ping is used.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use bollard::Docker;
use serde_json::Value;

const PING_TIMEOUT: Duration = Duration::from_secs(3);

/// The engine that answered last, tried first next time.
static LAST_HOST: Mutex<Option<String>> = Mutex::new(None);

/// A place a container engine may listen, with the name the user knows it by.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Endpoint {
    pub host: String,
    pub label: String,
}

/// What endpoint resolution reads from the environment; separate so tests need no real setup.
#[derive(Debug, Clone, Default)]
pub struct EndpointEnv {
    pub docker_host: Option<String>,
    pub docker_context: Option<String>,
    pub docker_config: Option<PathBuf>,
    pub home: Option<PathBuf>,
    pub xdg_runtime_dir: Option<PathBuf>,
}

fn non_empty(value: Option<String>) -> Option<String> {
    value.filter(|value| !value.trim().is_empty())
}

impl EndpointEnv {
    pub fn from_process() -> Self {
        let var = |name: &str| non_empty(std::env::var(name).ok());
        Self {
            docker_host: var("DOCKER_HOST"),
            docker_context: var("DOCKER_CONTEXT"),
            docker_config: var("DOCKER_CONFIG").map(PathBuf::from),
            home: var("HOME")
                .or_else(|| var("USERPROFILE"))
                .map(PathBuf::from),
            xdg_runtime_dir: var("XDG_RUNTIME_DIR").map(PathBuf::from),
        }
    }

    fn config_dir(&self) -> Option<PathBuf> {
        self.docker_config
            .clone()
            .or_else(|| self.home.as_ref().map(|home| home.join(".docker")))
    }
}

fn read_json(path: &Path) -> Option<Value> {
    serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()
}

/// The name of the current Docker context; `None` for the default context.
pub fn current_context(env: &EndpointEnv) -> Option<String> {
    let name = env.docker_context.clone().or_else(|| {
        read_json(&env.config_dir()?.join("config.json"))?
            .get("currentContext")?
            .as_str()
            .map(str::to_string)
    })?;
    (!name.is_empty() && name != "default").then_some(name)
}

/// The endpoint of the current Docker context; `None` for the default context.
fn context_endpoint(env: &EndpointEnv) -> Option<Endpoint> {
    let config_dir = env.config_dir()?;
    let name = current_context(env)?;
    // Each context lives in contexts/meta/<sha256 of its name>/meta.json.
    let entries = std::fs::read_dir(config_dir.join("contexts").join("meta")).ok()?;
    entries.flatten().find_map(|entry| {
        let meta = read_json(&entry.path().join("meta.json"))?;
        if meta.get("Name")?.as_str()? != name {
            return None;
        }
        let host = meta
            .pointer("/Endpoints/docker/Host")?
            .as_str()?
            .to_string();
        // Runtimes describe their context, e.g. "OrbStack"; others go by the context's name.
        let label = meta
            .pointer("/Metadata/Description")
            .and_then(Value::as_str)
            .filter(|description| !description.trim().is_empty())
            .map_or_else(|| format!("context {name}"), str::to_string);
        Some(Endpoint { host, label })
    })
}

fn socket(path: PathBuf, label: &str) -> Option<Endpoint> {
    path.exists().then(|| Endpoint {
        host: format!("unix://{}", path.display()),
        label: label.to_string(),
    })
}

/// The sockets of the common runtimes on this platform that exist.
fn known_sockets(env: &EndpointEnv) -> Vec<Endpoint> {
    let mut found = Vec::new();
    if cfg!(windows) {
        for (pipe, label) in [
            ("npipe:////./pipe/docker_engine", "Docker Desktop"),
            ("npipe:////./pipe/podman-machine-default", "Podman"),
        ] {
            found.push(Endpoint {
                host: pipe.to_string(),
                label: label.to_string(),
            });
        }
        return found;
    }
    if let Some(home) = &env.home {
        found.extend(socket(
            home.join(".docker/run/docker.sock"),
            "Docker Desktop",
        ));
        found.extend(socket(home.join(".orbstack/run/docker.sock"), "OrbStack"));
        if let Ok(profiles) = std::fs::read_dir(home.join(".colima")) {
            let mut profiles: Vec<PathBuf> = profiles.flatten().map(|entry| entry.path()).collect();
            profiles.sort();
            for profile in profiles {
                let name = profile
                    .file_name()
                    .map(|name| name.to_string_lossy().into_owned())
                    .unwrap_or_default();
                found.extend(socket(
                    profile.join("docker.sock"),
                    &format!("Colima {name}"),
                ));
            }
        }
        found.extend(socket(home.join(".rd/docker.sock"), "Rancher Desktop"));
    }
    if let Some(runtime_dir) = &env.xdg_runtime_dir {
        found.extend(socket(runtime_dir.join("docker.sock"), "rootless Docker"));
        found.extend(socket(runtime_dir.join("podman/podman.sock"), "Podman"));
    }
    found.extend(socket(PathBuf::from("/var/run/docker.sock"), "Docker"));
    found.extend(socket(PathBuf::from("/run/podman/podman.sock"), "Podman"));
    found
}

/// Every endpoint to try, in the order the `docker` CLI would pick them, without duplicates.
pub fn candidates(env: &EndpointEnv) -> Vec<Endpoint> {
    let mut all = Vec::new();
    if let Some(host) = &env.docker_host {
        all.push(Endpoint {
            host: host.clone(),
            label: "DOCKER_HOST".to_string(),
        });
    }
    all.extend(context_endpoint(env));
    all.extend(known_sockets(env));
    let mut seen = std::collections::HashSet::new();
    all.retain(|endpoint| seen.insert(endpoint.host.clone()));
    all
}

/// A host for messages, with the home folder as `~`.
fn display_host(host: &str, home: Option<&Path>) -> String {
    match home.map(|home| home.to_string_lossy().into_owned()) {
        Some(home) if !home.is_empty() => host.replace(&home, "~"),
        _ => host.to_string(),
    }
}

async fn answers(host: &str) -> Result<Docker, String> {
    let docker = Docker::connect_with_host(host).map_err(|e| match e {
        bollard::errors::Error::SocketNotFoundError(_) => "not running".to_string(),
        other => other.to_string(),
    })?;
    match tokio::time::timeout(PING_TIMEOUT, docker.ping()).await {
        Ok(Ok(_)) => Ok(docker),
        Ok(Err(e)) => Err(e.to_string()),
        Err(_) => Err("no answer".to_string()),
    }
}

/// Connects to the first engine that answers; the error names every endpoint that was tried.
pub async fn connect() -> Result<(Docker, Endpoint), String> {
    let env = EndpointEnv::from_process();
    let mut endpoints = candidates(&env);
    let last = LAST_HOST.lock().map(|last| last.clone()).unwrap_or(None);
    if let Some(index) = last.and_then(|last| endpoints.iter().position(|e| e.host == last)) {
        let endpoint = endpoints.remove(index);
        endpoints.insert(0, endpoint);
    }

    let mut tried = Vec::new();
    for endpoint in endpoints {
        match answers(&endpoint.host).await {
            Ok(docker) => {
                if let Ok(mut last) = LAST_HOST.lock() {
                    *last = Some(endpoint.host.clone());
                }
                return Ok((docker, endpoint));
            }
            Err(error) => tried.push(format!(
                "{} at {}: {error}",
                endpoint.label,
                display_host(&endpoint.host, env.home.as_deref())
            )),
        }
    }
    Err(if tried.is_empty() {
        "No Docker engine found. Install and start Docker Desktop, OrbStack, Colima, Rancher Desktop or Podman.".to_string()
    } else {
        format!(
            "No Docker engine answered. Start your container runtime and try again. Tried: {}.",
            tried.join("; ")
        )
    })
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    fn write(path: &Path, text: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    fn fake_socket(path: &Path) {
        write(path, "");
    }

    fn env(home: &Path) -> EndpointEnv {
        EndpointEnv {
            home: Some(home.to_path_buf()),
            ..EndpointEnv::default()
        }
    }

    fn hosts(endpoints: &[Endpoint]) -> Vec<String> {
        endpoints.iter().map(|e| e.host.clone()).collect()
    }

    #[test]
    fn the_current_context_comes_before_the_known_sockets() {
        let home = tempfile::tempdir().unwrap();
        let home = home.path();
        write(
            &home.join(".docker/config.json"),
            r#"{ "currentContext": "orbstack" }"#,
        );
        write(
            &home.join(".docker/contexts/meta/abc/meta.json"),
            r#"{ "Name": "orbstack", "Metadata": { "Description": "OrbStack" }, "Endpoints": { "docker": { "Host": "unix:///custom/orb.sock" } } }"#,
        );
        fake_socket(&home.join(".docker/run/docker.sock"));

        let found = candidates(&env(home));

        assert_eq!(found[0].host, "unix:///custom/orb.sock");
        assert_eq!(found[0].label, "OrbStack");
        assert_eq!(
            found[1].host,
            format!("unix://{}", home.join(".docker/run/docker.sock").display())
        );
    }

    #[test]
    fn docker_host_and_docker_context_win() {
        let home = tempfile::tempdir().unwrap();
        let home = home.path();
        write(
            &home.join(".docker/config.json"),
            r#"{ "currentContext": "orbstack" }"#,
        );
        write(
            &home.join(".docker/contexts/meta/a/meta.json"),
            r#"{ "Name": "orbstack", "Endpoints": { "docker": { "Host": "unix:///orb.sock" } } }"#,
        );
        write(
            &home.join(".docker/contexts/meta/b/meta.json"),
            r#"{ "Name": "colima", "Endpoints": { "docker": { "Host": "unix:///colima.sock" } } }"#,
        );

        let found = candidates(&EndpointEnv {
            docker_host: Some("tcp://127.0.0.1:2375".to_string()),
            docker_context: Some("colima".to_string()),
            ..env(home)
        });

        assert_eq!(
            hosts(&found)[..2],
            ["tcp://127.0.0.1:2375", "unix:///colima.sock"]
        );
        assert_eq!(found[1].label, "context colima");
    }

    #[test]
    fn known_runtime_sockets_are_found_and_named() {
        let home = tempfile::tempdir().unwrap();
        let home = home.path();
        let runtime_dir = tempfile::tempdir().unwrap();
        fake_socket(&home.join(".orbstack/run/docker.sock"));
        fake_socket(&home.join(".colima/default/docker.sock"));
        fake_socket(&home.join(".rd/docker.sock"));
        fake_socket(&runtime_dir.path().join("podman/podman.sock"));

        let found = candidates(&EndpointEnv {
            xdg_runtime_dir: Some(runtime_dir.path().to_path_buf()),
            ..env(home)
        });
        let labels: Vec<&str> = found.iter().map(|e| e.label.as_str()).collect();

        assert_eq!(
            labels[..4],
            ["OrbStack", "Colima default", "Rancher Desktop", "Podman"]
        );
    }

    #[test]
    fn the_default_context_and_missing_files_add_nothing() {
        let home = tempfile::tempdir().unwrap();
        let home = home.path();
        write(
            &home.join(".docker/config.json"),
            r#"{ "currentContext": "default" }"#,
        );

        let found = candidates(&env(home));

        assert!(
            found
                .iter()
                .all(|e| !e.label.starts_with("context")
                    && !e.host.contains(&*home.to_string_lossy()))
        );
    }

    #[test]
    fn duplicates_keep_their_first_place() {
        let home = tempfile::tempdir().unwrap();
        let home = home.path();
        let orb = home.join(".orbstack/run/docker.sock");
        fake_socket(&orb);
        let host = format!("unix://{}", orb.display());

        let found = candidates(&EndpointEnv {
            docker_host: Some(host.clone()),
            ..env(home)
        });

        assert_eq!(found.iter().filter(|e| e.host == host).count(), 1);
        assert_eq!(found[0].label, "DOCKER_HOST");
    }

    #[test]
    fn hosts_show_the_home_folder_as_tilde() {
        assert_eq!(
            display_host(
                "unix:///Users/me/.orbstack/run/docker.sock",
                Some(Path::new("/Users/me"))
            ),
            "unix://~/.orbstack/run/docker.sock"
        );
    }

    #[tokio::test]
    async fn a_missing_socket_reads_as_not_running() {
        let dir = tempfile::tempdir().unwrap();
        let host = format!("unix://{}", dir.path().join("gone.sock").display());

        assert_eq!(answers(&host).await.err().as_deref(), Some("not running"));
    }

    #[tokio::test]
    async fn a_socket_nobody_listens_on_does_not_answer() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("docker.sock");
        fake_socket(&path);

        assert!(answers(&format!("unix://{}", path.display()))
            .await
            .is_err());
    }
}
