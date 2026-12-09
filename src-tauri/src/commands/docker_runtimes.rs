//! Container runtimes that are installed on this machine, and how to start each one when its
//! engine does not answer: OrbStack, Docker Desktop, Rancher Desktop, Colima, Podman and the
//! Linux Docker services.

use std::ffi::OsString;
use std::path::PathBuf;
use std::process::Stdio;
use std::time::Duration;

use serde::{Deserialize, Serialize};

use super::docker_endpoint::{self, EndpointEnv};
use crate::platform::new_tokio_command;

/// `colima start` and `podman machine start` boot a VM, which can take a while the first time.
const START_TIMEOUT: Duration = Duration::from_secs(300);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Os {
    MacOs,
    Windows,
    Linux,
}

impl Os {
    fn current() -> Self {
        if cfg!(target_os = "macos") {
            Os::MacOs
        } else if cfg!(windows) {
            Os::Windows
        } else {
            Os::Linux
        }
    }
}

/// What detection reads from the machine; separate so tests run on fixture folders.
#[derive(Debug, Clone)]
pub struct RuntimeEnv {
    pub os: Os,
    /// The file system root, `/` outside tests.
    pub root: PathBuf,
    pub home: Option<PathBuf>,
    pub path: Option<OsString>,
    pub program_files: Option<PathBuf>,
    pub local_app_data: Option<PathBuf>,
    /// The current Docker context, which names the runtime the user works with.
    pub docker_context: Option<String>,
}

impl RuntimeEnv {
    pub fn from_process() -> Self {
        let var = |name: &str| std::env::var_os(name).filter(|value| !value.is_empty());
        Self {
            os: Os::current(),
            root: PathBuf::from("/"),
            home: var("HOME")
                .or_else(|| var("USERPROFILE"))
                .map(PathBuf::from),
            path: var("PATH"),
            program_files: var("ProgramFiles").map(PathBuf::from),
            local_app_data: var("LOCALAPPDATA").map(PathBuf::from),
            docker_context: docker_endpoint::current_context(&EndpointEnv::from_process()),
        }
    }

    /// Folders a CLI may live in; a GUI app often starts without the login shell's PATH.
    fn bin_dirs(&self) -> Vec<PathBuf> {
        let mut dirs: Vec<PathBuf> = self
            .path
            .as_ref()
            .map(|path| std::env::split_paths(path).collect())
            .unwrap_or_default();
        match self.os {
            Os::Windows => {
                if let Some(program_files) = &self.program_files {
                    dirs.push(program_files.join("RedHat").join("Podman"));
                }
            }
            Os::MacOs | Os::Linux => {
                for dir in [
                    "opt/homebrew/bin",
                    "usr/local/bin",
                    "opt/podman/bin",
                    "usr/bin",
                ] {
                    dirs.push(self.root.join(dir));
                }
                if let Some(home) = &self.home {
                    for dir in [".orbstack/bin", ".rd/bin", ".local/bin"] {
                        dirs.push(home.join(dir));
                    }
                }
            }
        }
        dirs
    }

    fn binary(&self, name: &str) -> Option<PathBuf> {
        let file = match self.os {
            Os::Windows => format!("{name}.exe"),
            Os::MacOs | Os::Linux => name.to_string(),
        };
        self.bin_dirs()
            .into_iter()
            .map(|dir| dir.join(&file))
            .find(|path| path.is_file())
    }

    /// A macOS app bundle in /Applications or ~/Applications.
    fn mac_app(&self, bundle: &str) -> bool {
        let system = self.root.join("Applications").join(bundle);
        let user = self
            .home
            .as_ref()
            .map(|home| home.join("Applications").join(bundle));
        system.is_dir() || user.is_some_and(|user| user.is_dir())
    }
}

/// A runtime the user can start from the Docker view.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct InstalledRuntime {
    pub id: String,
    pub label: String,
}

/// The command that starts a runtime. A `detached` one is the app itself and keeps running.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Launch {
    program: PathBuf,
    args: Vec<String>,
    detached: bool,
}

impl Launch {
    fn waits(program: PathBuf, args: &[&str]) -> Self {
        Self {
            program,
            args: args.iter().map(|arg| arg.to_string()).collect(),
            detached: false,
        }
    }

    fn app(program: PathBuf) -> Self {
        Self {
            program,
            args: Vec::new(),
            detached: true,
        }
    }

    fn mac_open(env: &RuntimeEnv, app: &str) -> Self {
        Self::waits(env.root.join("usr/bin/open"), &["-a", app])
    }
}

struct Found {
    runtime: InstalledRuntime,
    launch: Launch,
}

fn found(id: &str, label: &str, launch: Launch) -> Found {
    Found {
        runtime: InstalledRuntime {
            id: id.to_string(),
            label: label.to_string(),
        },
        launch,
    }
}

fn first_file(paths: impl IntoIterator<Item = PathBuf>) -> Option<PathBuf> {
    paths.into_iter().find(|path| path.is_file())
}

fn detect_mac(env: &RuntimeEnv) -> Vec<Found> {
    let mut all = Vec::new();
    if let Some(orbctl) = env.binary("orbctl") {
        all.push(found(
            "orbstack",
            "OrbStack",
            Launch::waits(orbctl, &["start"]),
        ));
    } else if env.mac_app("OrbStack.app") {
        all.push(found(
            "orbstack",
            "OrbStack",
            Launch::mac_open(env, "OrbStack"),
        ));
    }
    if env.mac_app("Docker.app") {
        all.push(found(
            "docker-desktop",
            "Docker Desktop",
            Launch::mac_open(env, "Docker"),
        ));
    }
    if env.mac_app("Rancher Desktop.app") {
        all.push(found(
            "rancher-desktop",
            "Rancher Desktop",
            Launch::mac_open(env, "Rancher Desktop"),
        ));
    }
    if let Some(colima) = env.binary("colima") {
        all.push(found("colima", "Colima", Launch::waits(colima, &["start"])));
    }
    if let Some(podman) = env.binary("podman") {
        all.push(found(
            "podman",
            "Podman",
            Launch::waits(podman, &["machine", "start"]),
        ));
    }
    all
}

fn detect_windows(env: &RuntimeEnv) -> Vec<Found> {
    let mut all = Vec::new();
    let program_files = env.program_files.as_ref();
    if let Some(app) = first_file(
        program_files.map(|dir| dir.join("Docker").join("Docker").join("Docker Desktop.exe")),
    ) {
        all.push(found("docker-desktop", "Docker Desktop", Launch::app(app)));
    }
    let rancher = [program_files, env.local_app_data.as_ref()]
        .into_iter()
        .flatten()
        .flat_map(|dir| {
            [
                dir.join("Rancher Desktop").join("Rancher Desktop.exe"),
                dir.join("Programs")
                    .join("Rancher Desktop")
                    .join("Rancher Desktop.exe"),
            ]
        });
    if let Some(app) = first_file(rancher) {
        all.push(found(
            "rancher-desktop",
            "Rancher Desktop",
            Launch::app(app),
        ));
    }
    if let Some(podman) = env.binary("podman") {
        all.push(found(
            "podman",
            "Podman",
            Launch::waits(podman, &["machine", "start"]),
        ));
    }
    all
}

fn detect_linux(env: &RuntimeEnv) -> Vec<Found> {
    let mut all = Vec::new();
    let systemctl = env.binary("systemctl");
    let user_unit = |unit: &str| {
        env.home
            .as_ref()
            .is_some_and(|home| home.join(".config/systemd/user").join(unit).is_file())
            || env.root.join("usr/lib/systemd/user").join(unit).is_file()
    };
    if let Some(systemctl) = &systemctl {
        if env.root.join("opt/docker-desktop").is_dir() {
            all.push(found(
                "docker-desktop",
                "Docker Desktop",
                Launch::waits(systemctl.clone(), &["--user", "start", "docker-desktop"]),
            ));
        }
        if user_unit("docker.service") {
            all.push(found(
                "docker-rootless",
                "rootless Docker",
                Launch::waits(systemctl.clone(), &["--user", "start", "docker"]),
            ));
        }
        let system_unit = [
            "usr/lib/systemd/system",
            "lib/systemd/system",
            "etc/systemd/system",
        ]
        .iter()
        .any(|dir| env.root.join(dir).join("docker.service").is_file());
        // The system service needs root; pkexec asks for the password in a desktop dialog.
        if let (true, Some(pkexec)) = (system_unit, env.binary("pkexec")) {
            all.push(found(
                "docker-engine",
                "Docker Engine",
                Launch::waits(pkexec, &[&systemctl.to_string_lossy(), "start", "docker"]),
            ));
        }
    }
    if let Some(app) = first_file([env.root.join("opt/rancher-desktop/rancher-desktop")]) {
        all.push(found(
            "rancher-desktop",
            "Rancher Desktop",
            Launch::app(app),
        ));
    }
    if let Some(colima) = env.binary("colima") {
        all.push(found("colima", "Colima", Launch::waits(colima, &["start"])));
    }
    if let (Some(systemctl), true) = (&systemctl, env.binary("podman").is_some()) {
        all.push(found(
            "podman",
            "Podman",
            Launch::waits(systemctl.clone(), &["--user", "start", "podman.socket"]),
        ));
    }
    all
}

/// The runtime a Docker context name points to, such as `orbstack` or `colima-dev`.
fn context_runtime(context: &str) -> Option<&'static str> {
    let context = context.to_ascii_lowercase();
    if context.starts_with("orbstack") {
        Some("orbstack")
    } else if context.starts_with("colima") {
        Some("colima")
    } else if context.starts_with("rancher-desktop") {
        Some("rancher-desktop")
    } else if context.starts_with("podman") {
        Some("podman")
    } else if context.starts_with("desktop-") {
        Some("docker-desktop")
    } else if context == "rootless" {
        Some("docker-rootless")
    } else {
        None
    }
}

/// Every runtime found, the one the current Docker context uses first.
fn detect(env: &RuntimeEnv) -> Vec<Found> {
    let mut all = match env.os {
        Os::MacOs => detect_mac(env),
        Os::Windows => detect_windows(env),
        Os::Linux => detect_linux(env),
    };
    if let Some(preferred) = env.docker_context.as_deref().and_then(context_runtime) {
        all.sort_by_key(|found| found.runtime.id != preferred);
    }
    all
}

pub fn installed(env: &RuntimeEnv) -> Vec<InstalledRuntime> {
    detect(env).into_iter().map(|found| found.runtime).collect()
}

/// The last lines of what a failed start printed, for the error message.
fn tail(output: &[u8]) -> String {
    let text = String::from_utf8_lossy(output);
    let lines: Vec<&str> = text
        .lines()
        .filter(|line| !line.trim().is_empty())
        .collect();
    lines[lines.len().saturating_sub(5)..].join("\n")
}

async fn launch(launch: Launch) -> Result<(), String> {
    let mut command = new_tokio_command(&launch.program);
    command.args(&launch.args).stdin(Stdio::null());
    if launch.detached {
        let mut child = command
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("Failed to open {}: {e}", launch.program.display()))?;
        // Reaps the app once it quits, so it leaves no zombie behind.
        tokio::spawn(async move {
            let _ = child.wait().await;
        });
        return Ok(());
    }
    let output = tokio::time::timeout(
        START_TIMEOUT,
        command
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .output(),
    )
    .await
    .map_err(|_| "The runtime did not finish starting within 5 minutes.".to_string())?
    .map_err(|e| format!("Failed to run {}: {e}", launch.program.display()))?;
    if output.status.success() {
        return Ok(());
    }
    let message = match tail(&output.stderr) {
        empty if empty.is_empty() => tail(&output.stdout),
        stderr => stderr,
    };
    Err(if message.is_empty() {
        format!("Starting failed ({}).", output.status)
    } else {
        message
    })
}

#[derive(Debug, Deserialize)]
pub struct StartRuntimeRequest {
    pub runtime: String,
}

/// Starts an installed runtime. Returns once its starter is done; the engine may still boot.
#[tauri::command]
pub async fn docker_start_runtime(req: StartRuntimeRequest) -> Result<(), String> {
    let env = RuntimeEnv::from_process();
    let found = detect(&env)
        .into_iter()
        .find(|found| found.runtime.id == req.runtime)
        .ok_or_else(|| format!("No installed runtime \"{}\".", req.runtime))?;
    launch(found.launch).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    fn touch(path: &Path) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, "").unwrap();
    }

    fn env(os: Os, root: &Path) -> RuntimeEnv {
        RuntimeEnv {
            os,
            root: root.to_path_buf(),
            home: Some(root.join("home")),
            path: None,
            program_files: Some(root.join("Program Files")),
            local_app_data: Some(root.join("home/AppData/Local")),
            docker_context: None,
        }
    }

    fn ids(env: &RuntimeEnv) -> Vec<String> {
        installed(env).into_iter().map(|r| r.id).collect()
    }

    fn launch_of(env: &RuntimeEnv, id: &str) -> Launch {
        detect(env)
            .into_iter()
            .find(|found| found.runtime.id == id)
            .unwrap()
            .launch
    }

    #[test]
    fn nothing_installed_finds_nothing() {
        let root = tempfile::tempdir().unwrap();
        for os in [Os::MacOs, Os::Windows, Os::Linux] {
            assert!(installed(&env(os, root.path())).is_empty());
        }
    }

    #[test]
    fn mac_apps_and_clis_are_found() {
        let root = tempfile::tempdir().unwrap();
        let root = root.path();
        std::fs::create_dir_all(root.join("Applications/Docker.app")).unwrap();
        std::fs::create_dir_all(root.join("home/Applications/Rancher Desktop.app")).unwrap();
        touch(&root.join("opt/homebrew/bin/orbctl"));
        touch(&root.join("opt/homebrew/bin/colima"));
        touch(&root.join("opt/podman/bin/podman"));
        let env = env(Os::MacOs, root);

        assert_eq!(
            ids(&env),
            [
                "orbstack",
                "docker-desktop",
                "rancher-desktop",
                "colima",
                "podman"
            ]
        );
        assert_eq!(
            launch_of(&env, "orbstack"),
            Launch::waits(root.join("opt/homebrew/bin/orbctl"), &["start"])
        );
        assert_eq!(
            launch_of(&env, "docker-desktop"),
            Launch::waits(root.join("usr/bin/open"), &["-a", "Docker"])
        );
        assert_eq!(launch_of(&env, "podman").args, ["machine", "start"]);
    }

    #[test]
    fn orbstack_without_its_cli_opens_the_app() {
        let root = tempfile::tempdir().unwrap();
        let root = root.path();
        std::fs::create_dir_all(root.join("Applications/OrbStack.app")).unwrap();

        assert_eq!(
            launch_of(&env(Os::MacOs, root), "orbstack"),
            Launch::waits(root.join("usr/bin/open"), &["-a", "OrbStack"])
        );
    }

    #[test]
    fn clis_on_the_path_are_found() {
        let root = tempfile::tempdir().unwrap();
        let root = root.path();
        touch(&root.join("tools/colima"));

        let found = ids(&RuntimeEnv {
            path: Some(root.join("tools").into_os_string()),
            ..env(Os::MacOs, root)
        });

        assert_eq!(found, ["colima"]);
    }

    #[test]
    fn windows_apps_start_detached() {
        let root = tempfile::tempdir().unwrap();
        let root = root.path();
        let desktop = root.join("Program Files/Docker/Docker/Docker Desktop.exe");
        touch(&desktop);
        touch(&root.join("home/AppData/Local/Programs/Rancher Desktop/Rancher Desktop.exe"));
        touch(&root.join("Program Files/RedHat/Podman/podman.exe"));
        let env = env(Os::Windows, root);

        assert_eq!(ids(&env), ["docker-desktop", "rancher-desktop", "podman"]);
        assert_eq!(launch_of(&env, "docker-desktop"), Launch::app(desktop));
        assert!(!launch_of(&env, "podman").detached);
    }

    #[test]
    fn linux_services_start_through_systemctl() {
        let root = tempfile::tempdir().unwrap();
        let root = root.path();
        // Joined the way detection joins it, so the path reads the same on Windows.
        let systemctl = root.join("usr/bin").join("systemctl");
        touch(&systemctl);
        touch(&root.join("usr/bin/pkexec"));
        touch(&root.join("usr/bin/podman"));
        touch(&root.join("usr/lib/systemd/system/docker.service"));
        touch(&root.join("home/.config/systemd/user/docker.service"));
        std::fs::create_dir_all(root.join("opt/docker-desktop")).unwrap();
        let env = env(Os::Linux, root);

        assert_eq!(
            ids(&env),
            [
                "docker-desktop",
                "docker-rootless",
                "docker-engine",
                "podman"
            ]
        );
        assert_eq!(
            launch_of(&env, "docker-engine"),
            Launch::waits(
                root.join("usr/bin/pkexec"),
                &[&systemctl.to_string_lossy(), "start", "docker"]
            )
        );
        assert_eq!(
            launch_of(&env, "podman").args,
            ["--user", "start", "podman.socket"]
        );
    }

    #[test]
    fn linux_services_need_systemctl() {
        let root = tempfile::tempdir().unwrap();
        let root = root.path();
        touch(&root.join("usr/bin/podman"));
        touch(&root.join("home/.config/systemd/user/docker.service"));

        assert!(installed(&env(Os::Linux, root)).is_empty());
    }

    #[test]
    fn the_current_context_comes_first() {
        let root = tempfile::tempdir().unwrap();
        let root = root.path();
        std::fs::create_dir_all(root.join("Applications/Docker.app")).unwrap();
        std::fs::create_dir_all(root.join("Applications/OrbStack.app")).unwrap();
        touch(&root.join("usr/local/bin/colima"));

        let found = ids(&RuntimeEnv {
            docker_context: Some("colima".to_string()),
            ..env(Os::MacOs, root)
        });

        assert_eq!(found, ["colima", "orbstack", "docker-desktop"]);
    }

    #[test]
    fn context_names_map_to_runtimes() {
        assert_eq!(context_runtime("orbstack"), Some("orbstack"));
        assert_eq!(context_runtime("colima-work"), Some("colima"));
        assert_eq!(context_runtime("desktop-linux"), Some("docker-desktop"));
        assert_eq!(context_runtime("rancher-desktop"), Some("rancher-desktop"));
        assert_eq!(context_runtime("my-remote"), None);
    }

    #[test]
    fn a_failed_start_keeps_the_last_lines() {
        let output = b"one\ntwo\n\nthree\nfour\nfive\nsix\n";
        assert_eq!(tail(output), "two\nthree\nfour\nfive\nsix");
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_failing_starter_reports_its_error() {
        let error = launch(Launch::waits(
            PathBuf::from("/bin/sh"),
            &["-c", "echo 'machine not found' >&2; exit 1"],
        ))
        .await
        .unwrap_err();

        assert_eq!(error, "machine not found");
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_starter_that_succeeds_is_done() {
        assert!(
            launch(Launch::waits(PathBuf::from("/bin/sh"), &["-c", "exit 0"]))
                .await
                .is_ok()
        );
    }
}
