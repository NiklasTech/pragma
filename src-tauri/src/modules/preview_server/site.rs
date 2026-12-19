//! One served folder: finds the file a request asks for, adds the live reload script to pages and
//! keeps a channel open to every page it served.

use std::io::SeekFrom;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use notify::RecommendedWatcher;
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::sync::broadcast;
use tokio::sync::broadcast::error::RecvError;

use super::http::{
    content_type, decode, encode_segment, escape_html, send, send_head, Request, HTML, TEXT,
};
use super::watch::{watch, LiveEvent};

const CLIENT: &str = include_str!("client.js");
/// Below this path the server answers itself instead of from the folder.
const OWN_PATH: &str = "__pragma";
const MAX_PAGE_BYTES: u64 = 64 * 1024 * 1024;
const KEEP_ALIVE: Duration = Duration::from_secs(15);

pub(super) struct Site {
    root: PathBuf,
    /// Unknown addresses answer with the start page, for apps that route in the browser.
    spa: AtomicBool,
    /// Dotfiles such as `.env` stay out of reach.
    hide_dotfiles: bool,
    events: broadcast::Sender<LiveEvent>,
    watcher: Mutex<Option<RecommendedWatcher>>,
}

#[derive(Debug, PartialEq, Eq)]
pub(super) enum Target {
    File(PathBuf),
    /// A folder asked for without its closing slash, which relative links need.
    Redirect,
    /// A folder without an `index.html`.
    Folder(PathBuf),
    Missing,
}

impl Site {
    pub fn new(root: PathBuf, spa: bool, hide_dotfiles: bool) -> Self {
        Self {
            root,
            spa: AtomicBool::new(spa),
            hide_dotfiles,
            events: broadcast::channel(16).0,
            watcher: Mutex::new(None),
        }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn spa(&self) -> bool {
        self.spa.load(Ordering::Relaxed)
    }

    pub fn set_spa(&self, spa: bool) {
        self.spa.store(spa, Ordering::Relaxed);
    }

    /// What a path below the folder stands for. Nothing outside the folder is ever found, also
    /// not through `..`, an encoded `..` or a symlink.
    pub fn resolve(&self, path: &str) -> Target {
        let Some(decoded) = decode(path) else {
            return Target::Missing;
        };
        let relative = Path::new(&decoded);
        let allowed = relative.components().all(|part| match part {
            Component::Normal(name) => {
                let dotted = name.to_string_lossy().starts_with('.') && name != ".well-known";
                !(self.hide_dotfiles && dotted)
            }
            _ => false,
        });
        if !allowed {
            return Target::Missing;
        }
        let Ok(found) = std::fs::canonicalize(self.root.join(relative)) else {
            return Target::Missing;
        };
        if !found.starts_with(&self.root) {
            return Target::Missing;
        }
        if !found.is_dir() {
            return Target::File(found);
        }
        if !path.is_empty() && !path.ends_with('/') {
            return Target::Redirect;
        }
        match std::fs::canonicalize(found.join("index.html")) {
            Ok(index) if index.starts_with(&self.root) && index.is_file() => Target::File(index),
            _ => Target::Folder(found),
        }
    }

    /// Answers a request for `path` (without a leading slash); `base` is the address of the folder
    /// on its server, empty or starting with a slash.
    pub async fn serve(
        &self,
        stream: &mut TcpStream,
        request: &Request,
        base: &str,
        path: &str,
    ) -> std::io::Result<()> {
        if !request.is_read() {
            return send(stream, request, 405, TEXT, b"Method not allowed").await;
        }
        if let Some(own) = path
            .strip_prefix(OWN_PATH)
            .and_then(|p| p.strip_prefix('/'))
        {
            return match own {
                "live.js" => {
                    let kind = content_type(Path::new(own));
                    send(stream, request, 200, kind, CLIENT.as_bytes()).await
                }
                "events" => self.stream_events(stream).await,
                _ => send(stream, request, 404, TEXT, b"Not found").await,
            };
        }
        match self.resolve(path) {
            Target::File(file) => self.send_file(stream, request, base, &file).await,
            Target::Redirect => {
                let location = format!("{base}/{path}/");
                send_head(stream, 301, TEXT, Some(0), &[("Location", location)]).await?;
                stream.shutdown().await
            }
            Target::Folder(dir) => {
                let page = with_client(self.listing(&dir).into_bytes(), base);
                send(stream, request, 200, HTML, &page).await
            }
            Target::Missing => {
                let wants_page = request
                    .header("accept")
                    .is_some_and(|accept| accept.contains("text/html"));
                if self.spa() && wants_page {
                    if let Target::File(index) = self.resolve("") {
                        return self.send_file(stream, request, base, &index).await;
                    }
                }
                if !wants_page {
                    return send(stream, request, 404, TEXT, b"Not found").await;
                }
                let shown = escape_html(&decode(path).unwrap_or_default());
                let page = simple_page("Not found", &format!("<p>/{shown} does not exist.</p>"));
                // With the script the page appears by itself once the file is written.
                send(
                    stream,
                    request,
                    404,
                    HTML,
                    &with_client(page.into_bytes(), base),
                )
                .await
            }
        }
    }

    async fn send_file(
        &self,
        stream: &mut TcpStream,
        request: &Request,
        base: &str,
        path: &Path,
    ) -> std::io::Result<()> {
        let Ok(mut file) = tokio::fs::File::open(path).await else {
            return send(stream, request, 404, TEXT, b"Not found").await;
        };
        let length = file.metadata().await?.len();
        let kind = content_type(path);
        if kind == HTML && length <= MAX_PAGE_BYTES {
            let mut page = Vec::new();
            file.read_to_end(&mut page).await?;
            return send(stream, request, 200, kind, &with_client(page, base)).await;
        }

        let (status, start, end) = match request.header("range").map(|r| parse_range(r, length)) {
            None => (200, 0, length),
            Some(Some((start, end))) => (206, start, end),
            Some(None) => {
                let range = format!("bytes */{length}");
                send_head(stream, 416, TEXT, Some(0), &[("Content-Range", range)]).await?;
                return stream.shutdown().await;
            }
        };
        let mut extra = vec![("Accept-Ranges", "bytes".to_string())];
        if status == 206 {
            extra.push((
                "Content-Range",
                format!("bytes {start}-{}/{length}", end - 1),
            ));
        }
        send_head(stream, status, kind, Some(end - start), &extra).await?;
        if request.method != "HEAD" {
            file.seek(SeekFrom::Start(start)).await?;
            tokio::io::copy(&mut file.take(end - start), stream).await?;
        }
        stream.shutdown().await
    }

    /// Keeps the connection open and passes on what changed. Watching starts with the first page.
    async fn stream_events(&self, stream: &mut TcpStream) -> std::io::Result<()> {
        let mut events = self.events.subscribe();
        self.start_watching();
        send_head(stream, 200, "text/event-stream", None, &[]).await?;
        stream.write_all(b"retry: 500\n\n").await?;
        loop {
            let message: &[u8] = match tokio::time::timeout(KEEP_ALIVE, events.recv()).await {
                Ok(Ok(LiveEvent::Css)) => b"event: css\ndata: \n\n",
                Ok(Ok(LiveEvent::Reload)) | Ok(Err(RecvError::Lagged(_))) => {
                    b"event: reload\ndata: \n\n"
                }
                Ok(Err(RecvError::Closed)) => return Ok(()),
                Err(_) => b": still here\n\n",
            };
            stream.write_all(message).await?;
        }
    }

    fn start_watching(&self) {
        let Ok(mut watcher) = self.watcher.lock() else {
            return;
        };
        if watcher.is_some() {
            return;
        }
        match watch(&self.root, self.events.clone()) {
            Ok(started) => *watcher = Some(started),
            Err(e) => log::warn!("live reload is off for {}: {e}", self.root.display()),
        }
    }

    fn listing(&self, dir: &Path) -> String {
        let mut entries: Vec<(bool, String)> = std::fs::read_dir(dir)
            .into_iter()
            .flatten()
            .flatten()
            .map(|entry| {
                (
                    !entry.path().is_dir(),
                    entry.file_name().to_string_lossy().into_owned(),
                )
            })
            .filter(|(_, name)| !(self.hide_dotfiles && name.starts_with('.')))
            .collect();
        entries.sort();
        let up = if dir == self.root {
            ""
        } else {
            "<li><a href=\"../\">../</a></li>"
        };
        let rows: String = entries
            .iter()
            .map(|(file, name)| {
                let slash = if *file { "" } else { "/" };
                let shown = escape_html(name);
                format!(
                    "<li><a href=\"{}{slash}\">{shown}{slash}</a></li>",
                    encode_segment(name)
                )
            })
            .collect();
        let name = dir.strip_prefix(&self.root).unwrap_or(dir);
        let title = format!("/{}", escape_html(&name.to_string_lossy()));
        simple_page(&title, &format!("<ul>{up}{rows}</ul>"))
    }
}

fn simple_page(title: &str, body: &str) -> String {
    format!(
        "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\"><title>{title}</title><style>:root{{color-scheme:light dark}}body{{font:15px/1.7 system-ui,sans-serif;max-width:48rem;margin:2rem auto;padding:0 1.5rem}}h1{{font-size:1.2rem}}ul{{list-style:none;padding:0}}</style></head><body><h1>{title}</h1>{body}</body></html>"
    )
}

/// Puts the live reload script at the end of the page's body, or of the page without one.
pub(super) fn with_client(page: Vec<u8>, base: &str) -> Vec<u8> {
    let tag = format!("<script src=\"{base}/{OWN_PATH}/live.js\"></script>");
    let close = b"</body";
    let at = page
        .windows(close.len())
        .rposition(|part| part.eq_ignore_ascii_case(close))
        .unwrap_or(page.len());
    let mut out = Vec::with_capacity(page.len() + tag.len());
    out.extend_from_slice(&page[..at]);
    out.extend_from_slice(tag.as_bytes());
    out.extend_from_slice(&page[at..]);
    out
}

/// The bytes a `Range` header asks for as start and end (exclusive), which video and audio need.
pub(super) fn parse_range(header: &str, length: u64) -> Option<(u64, u64)> {
    let (start, end) = header
        .strip_prefix("bytes=")?
        .split(',')
        .next()?
        .split_once('-')?;
    let (start, end) = match (start.trim(), end.trim()) {
        ("", last) => (length.saturating_sub(last.parse().ok()?), length),
        (first, "") => (first.parse().ok()?, length),
        (first, last) => {
            let last: u64 = last.parse().ok()?;
            (first.parse().ok()?, last.saturating_add(1).min(length))
        }
    };
    (start < end).then_some((start, end))
}
