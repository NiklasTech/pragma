//! Tells open pages when a file they may use changed.

use std::collections::HashSet;
use std::path::{Component, Path, PathBuf};
use std::sync::mpsc::{self, Receiver};
use std::time::{Duration, Instant};

use notify::{Config, Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use tokio::sync::broadcast;

use super::http::{content_type, TEXT, UNKNOWN_TYPE};

const QUIET_PERIOD: Duration = Duration::from_millis(80);
const MAX_BATCH_DELAY: Duration = Duration::from_millis(500);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum LiveEvent {
    /// Only stylesheets changed, so a page can swap them without reloading.
    Css,
    Reload,
}

/// Whether a page can depend on the file; logs, notes, editor files and packages do not count.
fn concerns_pages(root: &Path, path: &Path) -> bool {
    let Ok(relative) = path.strip_prefix(root) else {
        return false;
    };
    let skipped = relative.components().any(
        |part| matches!(part, Component::Normal(name) if name == ".git" || name == "node_modules"),
    );
    let shown_file = path
        .file_name()
        .is_some_and(|name| !name.to_string_lossy().starts_with('.'));
    let kind = content_type(path);
    !skipped && shown_file && kind != UNKNOWN_TYPE && kind != TEXT
}

/// What open pages have to do after these files changed, if anything.
pub(super) fn event_for(root: &Path, paths: &HashSet<PathBuf>) -> Option<LiveEvent> {
    let mut changed = paths
        .iter()
        .filter(|path| concerns_pages(root, path))
        .peekable();
    changed.peek()?;
    let only_css = changed.all(|path| {
        path.extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("css"))
    });
    Some(if only_css {
        LiveEvent::Css
    } else {
        LiveEvent::Reload
    })
}

fn debounce(rx: Receiver<PathBuf>, root: PathBuf, events: broadcast::Sender<LiveEvent>) {
    while let Ok(first) = rx.recv() {
        let mut batch = HashSet::from([first]);
        let deadline = Instant::now() + MAX_BATCH_DELAY;
        while let Some(left) = deadline.checked_duration_since(Instant::now()) {
            match rx.recv_timeout(QUIET_PERIOD.min(left)) {
                Ok(path) => {
                    batch.insert(path);
                }
                Err(_) => break,
            }
        }
        if let Some(event) = event_for(&root, &batch) {
            // Without an open page nobody listens, which is fine.
            let _ = events.send(event);
        }
    }
}

/// Watches the folder until the returned watcher is dropped.
pub(super) fn watch(
    root: &Path,
    events: broadcast::Sender<LiveEvent>,
) -> Result<RecommendedWatcher, String> {
    let (tx, rx) = mpsc::channel::<PathBuf>();
    let mut watcher = RecommendedWatcher::new(
        move |result: notify::Result<Event>| {
            let Ok(event) = result else { return };
            if matches!(event.kind, EventKind::Access(_)) {
                return;
            }
            for path in event.paths {
                let _ = tx.send(path);
            }
        },
        Config::default(),
    )
    .map_err(|e| format!("Cannot watch the folder: {e}"))?;
    watcher
        .watch(root, RecursiveMode::Recursive)
        .map_err(|e| format!("Cannot watch {}: {e}", root.display()))?;
    let root = root.to_path_buf();
    std::thread::Builder::new()
        .name("live-reload".to_string())
        .spawn(move || debounce(rx, root, events))
        .map_err(|e| format!("Cannot start the watcher: {e}"))?;
    Ok(watcher)
}
