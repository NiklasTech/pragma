//! Installs the `pragma` terminal command where no installer does: a macOS app dragged out of
//! the DMG and the Linux AppImage. The Windows installers and the .deb/.rpm packages put
//! `pragma` on the PATH themselves.
//!
//! The command goes to `~/.local/bin/pragma` on the first start. Later starts only refresh a
//! command Pragma wrote (for example after the app moved); a file someone else wrote, or a
//! command the user deleted, stays as it is.

mod profile;
mod shim;

use std::io;
use std::path::{Path, PathBuf};

pub use shim::MARKER;

/// What the command starts.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Launcher {
    MacApp(PathBuf),
    AppImage(PathBuf),
}

pub struct Install<'a> {
    pub home: &'a Path,
    /// Records that Pragma installed the command once, so a deleted command stays deleted.
    pub state_file: &'a Path,
    pub launcher: &'a Launcher,
    pub shell: &'a str,
    /// The login shell's own PATH, before Pragma added anything to it.
    pub shell_path: Option<&'a str>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Outcome {
    Installed {
        profile: Option<PathBuf>,
    },
    Updated,
    Unchanged,
    /// `~/.local/bin/pragma` exists and Pragma did not write it.
    Foreign,
    /// The user deleted the command Pragma installed.
    Removed,
}

pub fn install(request: &Install<'_>) -> io::Result<Outcome> {
    let bin_dir = request.home.join(".local").join("bin");
    let target = bin_dir.join("pragma");
    let script = shim::script(request.launcher);
    let installed_before = request.state_file.exists();

    let outcome = match std::fs::read_to_string(&target) {
        Ok(current) if !current.contains(MARKER) => return Ok(Outcome::Foreign),
        Ok(current) if current == script => return Ok(Outcome::Unchanged),
        Ok(_) => {
            shim::write(&target, &script)?;
            Outcome::Updated
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            if installed_before {
                return Ok(Outcome::Removed);
            }
            shim::write(&target, &script)?;
            let profile =
                profile::ensure_on_path(request.home, &bin_dir, request.shell, request.shell_path)?;
            Outcome::Installed { profile }
        }
        Err(error) => return Err(error),
    };

    if let Some(parent) = request.state_file.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(request.state_file, target.to_string_lossy().as_bytes())?;
    Ok(outcome)
}

/// The app this process runs from, when it can carry its own command.
pub fn current_launcher() -> Option<Launcher> {
    #[cfg(target_os = "macos")]
    {
        let exe = std::env::current_exe().ok()?;
        exe.ancestors()
            .find(|dir| dir.extension().is_some_and(|ext| ext == "app"))
            .map(|app| Launcher::MacApp(app.to_path_buf()))
    }
    #[cfg(target_os = "linux")]
    {
        std::env::var_os("APPIMAGE")
            .filter(|path| !path.is_empty())
            .map(|path| Launcher::AppImage(PathBuf::from(path)))
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        None
    }
}

/// Installs or refreshes the command for an installed release build.
pub fn install_on_start(app_data_dir: &Path) {
    if cfg!(debug_assertions) {
        return;
    }
    let Some(launcher) = current_launcher() else {
        return;
    };
    let Some(home) = std::env::var_os("HOME").map(PathBuf::from) else {
        return;
    };
    let shell = crate::modules::env_loader::default_shell();
    let request = Install {
        home: &home,
        state_file: &app_data_dir.join("shell-command"),
        launcher: &launcher,
        shell: &shell,
        shell_path: crate::modules::env_loader::login_shell_path(),
    };
    match install(&request) {
        Ok(outcome) => log::info!("pragma command: {outcome:?}"),
        Err(error) => log::warn!("could not install the pragma command: {error}"),
    }
}

// The command exists only on macOS and Linux, and the tests use Unix paths.
#[cfg(all(test, unix))]
mod tests;
