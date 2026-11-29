//! js-debug's DAP server keeps listening after its session ends, so it would outlive a Pragma
//! that is killed or crashes. Node preloads this script (`--require`): Pragma holds the adapter's
//! stdin open, and when that pipe closes the server exits.

use std::path::{Path, PathBuf};

// Worker threads inherit `--require` but have no stdin of their own, so only the main thread watches.
const SCRIPT: &str = r#"// Written by Pragma: ends js-debug when Pragma, which holds stdin open, is gone.
if (require("worker_threads").isMainThread) {
  process.stdin.on("end", () => process.exit(0));
  process.stdin.on("error", () => process.exit(0));
  process.stdin.resume();
}
"#;

pub(super) fn watchdog_path(adapters_dir: &Path) -> PathBuf {
    adapters_dir.join("node").join("pragma-exit-with-parent.js")
}

/// Writes the script unless an identical copy is already there.
pub(super) fn ensure(adapters_dir: &Path) -> std::io::Result<()> {
    let path = watchdog_path(adapters_dir);
    if std::fs::read_to_string(&path).is_ok_and(|current| current == SCRIPT) {
        return Ok(());
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(path, SCRIPT)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ensure_writes_the_script_and_replaces_a_stale_copy() {
        let dir = tempfile::tempdir().unwrap();
        ensure(dir.path()).unwrap();
        let path = watchdog_path(dir.path());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), SCRIPT);

        std::fs::write(&path, "old").unwrap();
        ensure(dir.path()).unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), SCRIPT);
    }
}
