use super::profile::BLOCK_START;
use super::*;

struct Home {
    dir: tempfile::TempDir,
}

impl Home {
    fn new() -> Self {
        Self {
            dir: tempfile::tempdir().unwrap(),
        }
    }
    fn path(&self) -> &Path {
        self.dir.path()
    }
    fn command(&self) -> PathBuf {
        self.path().join(".local/bin/pragma")
    }
    fn state(&self) -> PathBuf {
        self.path().join("data/shell-command")
    }
    fn run(&self, launcher: &Launcher, shell: &str, shell_path: Option<&str>) -> Outcome {
        install(&Install {
            home: self.path(),
            state_file: &self.state(),
            launcher,
            shell,
            shell_path,
        })
        .unwrap()
    }
}

fn app(path: &str) -> Launcher {
    Launcher::MacApp(PathBuf::from(path))
}

#[test]
fn the_first_start_installs_the_command_and_puts_it_on_the_path() {
    let home = Home::new();
    std::fs::write(home.path().join(".zprofile"), "export EDITOR=vim").unwrap();

    let outcome = home.run(
        &app("/Applications/Pragma.app"),
        "/bin/zsh",
        Some("/usr/bin:/bin"),
    );

    assert_eq!(
        outcome,
        Outcome::Installed {
            profile: Some(home.path().join(".zprofile"))
        }
    );
    let script = std::fs::read_to_string(home.command()).unwrap();
    assert!(script.contains(MARKER));
    assert!(script.contains("APP='/Applications/Pragma.app'"));
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(home.command())
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o777, 0o755);
    }
    let profile = std::fs::read_to_string(home.path().join(".zprofile")).unwrap();
    assert!(profile.starts_with("export EDITOR=vim\n\n# >>> pragma command >>>"));
    assert!(home.state().exists());

    assert_eq!(
        home.run(
            &app("/Applications/Pragma.app"),
            "/bin/zsh",
            Some("/usr/bin:/bin")
        ),
        Outcome::Unchanged
    );
    let again = std::fs::read_to_string(home.path().join(".zprofile")).unwrap();
    assert_eq!(again.matches(BLOCK_START).count(), 1);
}

#[test]
fn a_path_that_already_has_the_folder_leaves_the_profile_alone() {
    let home = Home::new();
    let bin = home.path().join(".local/bin");
    let shell_path = format!("/usr/bin:{}", bin.display());

    let outcome = home.run(
        &app("/Applications/Pragma.app"),
        "/bin/zsh",
        Some(&shell_path),
    );

    assert_eq!(outcome, Outcome::Installed { profile: None });
    assert!(!home.path().join(".zprofile").exists());
}

#[test]
fn a_command_someone_else_wrote_is_left_untouched() {
    let home = Home::new();
    std::fs::create_dir_all(home.command().parent().unwrap()).unwrap();
    std::fs::write(home.command(), "#!/bin/sh\necho mine\n").unwrap();

    let outcome = home.run(&app("/Applications/Pragma.app"), "/bin/zsh", None);

    assert_eq!(outcome, Outcome::Foreign);
    assert_eq!(
        std::fs::read_to_string(home.command()).unwrap(),
        "#!/bin/sh\necho mine\n"
    );
    assert!(!home.path().join(".zprofile").exists());
}

#[test]
fn a_command_the_user_deleted_stays_deleted() {
    let home = Home::new();
    home.run(&app("/Applications/Pragma.app"), "/bin/zsh", None);
    std::fs::remove_file(home.command()).unwrap();

    assert_eq!(
        home.run(&app("/Applications/Pragma.app"), "/bin/zsh", None),
        Outcome::Removed
    );
    assert!(!home.command().exists());
}

#[test]
fn a_moved_app_updates_the_command_but_not_the_profile() {
    let home = Home::new();
    home.run(&app("/Applications/Pragma.app"), "/bin/zsh", None);
    std::fs::write(home.path().join(".zprofile"), "").unwrap();

    let outcome = home.run(&app("/Users/me/Apps/Pragma.app"), "/bin/zsh", None);

    assert_eq!(outcome, Outcome::Updated);
    assert!(std::fs::read_to_string(home.command())
        .unwrap()
        .contains("APP='/Users/me/Apps/Pragma.app'"));
    assert_eq!(
        std::fs::read_to_string(home.path().join(".zprofile")).unwrap(),
        ""
    );
}

#[test]
fn each_shell_gets_its_own_profile() {
    let home = Home::new();
    let (fish, fish_block) = profile::profile_for(home.path(), "/opt/homebrew/bin/fish");
    assert_eq!(fish, home.path().join(".config/fish/conf.d/pragma.fish"));
    assert!(fish_block.contains("set -gx PATH"));
    assert_eq!(
        profile::profile_for(home.path(), "/bin/sh").0,
        home.path().join(".profile")
    );
    let bash = profile::profile_for(home.path(), "/bin/bash").0;
    if cfg!(target_os = "macos") {
        assert_eq!(bash, home.path().join(".bash_profile"));
    } else {
        assert_eq!(bash, home.path().join(".bashrc"));
    }
}

#[cfg(unix)]
#[test]
fn the_command_runs_the_app_even_with_a_quote_in_its_path() {
    use std::os::unix::fs::PermissionsExt;

    let home = Home::new();
    let app_dir = home.path().join("It's Pragma.app");
    let binary = app_dir.join("Contents/MacOS/pragma");
    std::fs::create_dir_all(binary.parent().unwrap()).unwrap();
    std::fs::write(&binary, "#!/bin/sh\necho \"pragma $*\"\n").unwrap();
    std::fs::set_permissions(&binary, std::fs::Permissions::from_mode(0o755)).unwrap();
    home.run(&Launcher::MacApp(app_dir.clone()), "/bin/zsh", None);

    let output = std::process::Command::new("sh")
        .arg(home.command())
        .arg("--version")
        .output()
        .unwrap();
    assert_eq!(
        String::from_utf8_lossy(&output.stdout),
        "pragma --version\n"
    );

    std::fs::remove_dir_all(&app_dir).unwrap();
    let gone = std::process::Command::new("sh")
        .arg(home.command())
        .arg(".")
        .output()
        .unwrap();
    assert!(!gone.status.success());
    assert!(String::from_utf8_lossy(&gone.stderr).contains("no longer exists"));
}

#[cfg(unix)]
#[test]
fn the_appimage_command_passes_version_through() {
    use std::os::unix::fs::PermissionsExt;

    let home = Home::new();
    let image = home.path().join("Pragma.AppImage");
    std::fs::write(&image, "#!/bin/sh\necho \"image $*\"\n").unwrap();
    std::fs::set_permissions(&image, std::fs::Permissions::from_mode(0o755)).unwrap();
    home.run(&Launcher::AppImage(image), "/bin/bash", None);

    let output = std::process::Command::new("sh")
        .arg(home.command())
        .arg("-v")
        .output()
        .unwrap();
    assert_eq!(String::from_utf8_lossy(&output.stdout), "image -v\n");
}
