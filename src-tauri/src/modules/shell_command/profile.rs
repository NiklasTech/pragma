//! Puts `~/.local/bin` on the login shell's PATH when it is not there yet, with a marked block
//! in the shell's profile that the user can remove.

use std::io;
use std::path::{Path, PathBuf};

pub(super) const BLOCK_START: &str = "# >>> pragma command >>>";

const POSIX_BLOCK: &str = r#"# >>> pragma command >>>
case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) export PATH="$HOME/.local/bin:$PATH" ;; esac
# <<< pragma command <<<
"#;

const FISH_BLOCK: &str = r#"# >>> pragma command >>>
contains $HOME/.local/bin $PATH; or set -gx PATH $HOME/.local/bin $PATH
# <<< pragma command <<<
"#;

/// Returns the profile it changed, if any.
pub(super) fn ensure_on_path(
    home: &Path,
    bin_dir: &Path,
    shell: &str,
    shell_path: Option<&str>,
) -> io::Result<Option<PathBuf>> {
    let on_path =
        shell_path.is_some_and(|path| std::env::split_paths(path).any(|entry| entry == bin_dir));
    if on_path {
        return Ok(None);
    }

    let (profile, block) = profile_for(home, shell);
    let current = match std::fs::read_to_string(&profile) {
        Ok(current) => current,
        Err(error) if error.kind() == io::ErrorKind::NotFound => String::new(),
        Err(error) => return Err(error),
    };
    if current.contains(BLOCK_START) {
        return Ok(None);
    }

    let mut next = current;
    if !next.is_empty() && !next.ends_with('\n') {
        next.push('\n');
    }
    if !next.is_empty() {
        next.push('\n');
    }
    next.push_str(block);
    if let Some(parent) = profile.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(&profile, next)?;
    Ok(Some(profile))
}

/// The file the login shell reads at start, and the block it understands.
pub(super) fn profile_for(home: &Path, shell: &str) -> (PathBuf, &'static str) {
    let name = Path::new(shell)
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_default();
    match name.as_str() {
        "zsh" => (home.join(".zprofile"), POSIX_BLOCK),
        "fish" => (
            home.join(".config")
                .join("fish")
                .join("conf.d")
                .join("pragma.fish"),
            FISH_BLOCK,
        ),
        // macOS terminals start login shells; Linux terminals start interactive ones.
        "bash" if cfg!(target_os = "macos") => (home.join(".bash_profile"), POSIX_BLOCK),
        "bash" => (home.join(".bashrc"), POSIX_BLOCK),
        _ => (home.join(".profile"), POSIX_BLOCK),
    }
}
