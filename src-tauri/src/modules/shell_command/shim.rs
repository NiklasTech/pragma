use std::io;
use std::path::Path;

use super::Launcher;

/// Marks a `pragma` command Pragma wrote, so it never touches someone else's.
pub const MARKER: &str = "pragma-cli-shim";

const HEADER: &str = "#!/bin/sh\n# Installed by Pragma (pragma-cli-shim). Delete this file to remove the command; Pragma will not add it again.\n";

const MAC_BODY: &str = r#"
if [ ! -d "$APP" ]; then
  echo "pragma: $APP no longer exists. Delete $0 to remove this command." >&2
  exit 1
fi

for arg do
  case "$arg" in
    -v | --version | -h | --help) exec "$APP/Contents/MacOS/pragma" "$@" ;;
  esac
done

# Processes started through `open` run with / as their working directory.
for arg do
  shift
  case "$arg" in
    -* | /*) ;;
    *) arg="$PWD/$arg" ;;
  esac
  set -- "$@" "$arg"
done

if [ "$#" -eq 0 ]; then
  exec open -n -a "$APP"
fi
exec open -n -a "$APP" --args "$@"
"#;

const APPIMAGE_BODY: &str = r#"
if [ ! -x "$APPIMAGE" ]; then
  echo "pragma: $APPIMAGE no longer exists. Delete $0 to remove this command." >&2
  exit 1
fi

for arg do
  case "$arg" in
    -v | --version | -h | --help) exec "$APPIMAGE" "$@" ;;
  esac
done

# Start the app detached, so the terminal stays usable.
nohup "$APPIMAGE" "$@" >/dev/null 2>&1 &
"#;

pub(super) fn script(launcher: &Launcher) -> String {
    match launcher {
        Launcher::MacApp(app) => {
            format!(
                "{HEADER}\nAPP={}\n{MAC_BODY}",
                quote(&app.to_string_lossy())
            )
        }
        Launcher::AppImage(image) => format!(
            "{HEADER}\nAPPIMAGE={}\n{APPIMAGE_BODY}",
            quote(&image.to_string_lossy())
        ),
    }
}

/// A single-quoted shell word.
fn quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', r"'\''"))
}

pub(super) fn write(target: &Path, script: &str) -> io::Result<()> {
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(target, script)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(target, std::fs::Permissions::from_mode(0o755))?;
    }
    Ok(())
}
