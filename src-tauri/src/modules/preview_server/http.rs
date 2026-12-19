//! The smallest HTTP/1.1 that a browser needs to load a page and its files: GET and HEAD, one
//! request per connection, no directory listings.

use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

use super::Content;

const MAX_HEAD_BYTES: usize = 16 * 1024;
const MAX_FILE_BYTES: u64 = 64 * 1024 * 1024;

pub(super) async fn serve(listener: TcpListener, content: Arc<Mutex<Content>>) {
    loop {
        let Ok((stream, _)) = listener.accept().await else {
            continue;
        };
        let content = Arc::clone(&content);
        tauri::async_runtime::spawn(async move {
            let _ = handle(stream, content).await;
        });
    }
}

async fn handle(mut stream: TcpStream, content: Arc<Mutex<Content>>) -> std::io::Result<()> {
    let mut head = Vec::new();
    let mut buf = [0u8; 4096];
    while !head.windows(4).any(|w| w == b"\r\n\r\n") {
        let n = stream.read(&mut buf).await?;
        if n == 0 || head.len() > MAX_HEAD_BYTES {
            return Ok(());
        }
        head.extend_from_slice(&buf[..n]);
    }
    let head = String::from_utf8_lossy(&head);
    let mut parts = head.lines().next().unwrap_or_default().split(' ');
    let method = parts.next().unwrap_or_default();
    let target = parts.next().unwrap_or_default();

    let response = if method != "GET" && method != "HEAD" {
        respond(
            405,
            "text/plain; charset=utf-8",
            b"Method not allowed".to_vec(),
        )
    } else {
        let (document, resolved) = {
            let content = content.lock().map_err(|_| std::io::Error::other("lock"))?;
            (document(&content, target), resolve(&content.roots, target))
        };
        match (document, resolved) {
            (Some(html), _) => respond(200, "text/html; charset=utf-8", html.into_bytes()),
            (None, Some(file)) => match read_file(&file).await {
                Some(body) => respond(200, content_type(&file), body),
                None => respond(404, "text/plain; charset=utf-8", b"Not found".to_vec()),
            },
            (None, None) => respond(404, "text/plain; charset=utf-8", b"Not found".to_vec()),
        }
    };
    let (header, body) = response;
    if method == "HEAD" {
        stream.write_all(header.as_bytes()).await?;
    } else {
        stream.write_all(header.as_bytes()).await?;
        stream.write_all(&body).await?;
    }
    stream.shutdown().await
}

fn respond(status: u16, content_type: &str, body: Vec<u8>) -> (String, Vec<u8>) {
    let reason = match status {
        200 => "OK",
        404 => "Not Found",
        _ => "Method Not Allowed",
    };
    let header = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n",
        body.len()
    );
    (header, body)
}

async fn read_file(path: &Path) -> Option<Vec<u8>> {
    let meta = tokio::fs::metadata(path).await.ok()?;
    if !meta.is_file() || meta.len() > MAX_FILE_BYTES {
        return None;
    }
    tokio::fs::read(path).await.ok()
}

/// The page Pragma made under this token, if there is one.
fn document(content: &Content, target: &str) -> Option<String> {
    let token = target.split(['?', '#']).next()?.strip_prefix('/')?;
    content
        .documents
        .iter()
        .find(|(id, _)| id == token)
        .map(|(_, html)| html.clone())
}

/// The file a request asks for: `/<token>/<path>` inside the token's folder, a folder's
/// `index.html`, and nothing that leaves the folder, also not through a symlink.
pub(super) fn resolve(roots: &HashMap<String, PathBuf>, target: &str) -> Option<PathBuf> {
    let path = target.split(['?', '#']).next()?;
    let rest = path.strip_prefix('/')?;
    let (token, relative) = rest.split_once('/').unwrap_or((rest, ""));
    let root = roots.get(token)?;
    let decoded = decode(relative)?;
    let relative = Path::new(&decoded);
    if relative
        .components()
        .any(|part| !matches!(part, Component::Normal(_)))
    {
        return None;
    }
    let mut file = root.join(relative);
    if file.is_dir() {
        file = file.join("index.html");
    }
    let file = std::fs::canonicalize(file).ok()?;
    file.starts_with(root).then_some(file)
}

fn decode(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = text.get(i + 1..i + 3)?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

pub(super) fn encode_segment(segment: &str) -> String {
    segment
        .bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

fn content_type(path: &Path) -> &'static str {
    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" | "cjs" => "text/javascript; charset=utf-8",
        "json" | "map" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "wasm" => "application/wasm",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "xml" => "application/xml; charset=utf-8",
        "txt" | "md" | "markdown" | "csv" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}
