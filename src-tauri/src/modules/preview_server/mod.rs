//! A local web server for file previews, so an HTML page loads its CSS, scripts and images like
//! in a browser, and a Markdown preview its relative images. It listens on 127.0.0.1 only and
//! serves a folder under a random token, never anything outside that folder.

mod http;

use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use tokio::sync::OnceCell;

const MAX_DOCUMENTS: usize = 8;
const MAX_DOCUMENT_BYTES: usize = 64 * 1024 * 1024;

/// What the server answers with: folders, and single pages Pragma made itself, by token.
#[derive(Default)]
struct Content {
    roots: HashMap<String, PathBuf>,
    /// The newest pages; older ones are dropped.
    documents: VecDeque<(String, String)>,
}

struct PreviewServer {
    port: u16,
    content: Arc<Mutex<Content>>,
}

static SERVER: OnceCell<PreviewServer> = OnceCell::const_new();

async fn server() -> Result<&'static PreviewServer, String> {
    SERVER
        .get_or_try_init(|| async {
            let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
                .await
                .map_err(|e| format!("Cannot start the preview server: {e}"))?;
            let port = listener
                .local_addr()
                .map_err(|e| format!("Cannot start the preview server: {e}"))?
                .port();
            let content = Arc::new(Mutex::new(Content::default()));
            tauri::async_runtime::spawn(http::serve(listener, Arc::clone(&content)));
            Ok(PreviewServer { port, content })
        })
        .await
}

/// The folder a file is served from: the project it belongs to, else the file's own folder.
fn serve_root(file: &Path, root: Option<&Path>) -> Option<PathBuf> {
    match root {
        Some(root) if file.starts_with(root) => Some(root.to_path_buf()),
        _ => file.parent().map(Path::to_path_buf),
    }
}

/// The address a file is served at, for an iframe or an image.
#[tauri::command]
pub async fn preview_url(path: String, root: Option<String>) -> Result<String, String> {
    let file = std::fs::canonicalize(&path).map_err(|e| format!("Cannot preview {path}: {e}"))?;
    let root = root
        .as_deref()
        .and_then(|root| std::fs::canonicalize(root).ok());
    let base = serve_root(&file, root.as_deref()).ok_or("The file has no folder")?;
    let relative = file
        .strip_prefix(&base)
        .map_err(|_| "The file is outside its folder".to_string())?;

    let server = server().await?;
    let token = {
        let roots = &mut server.content.lock().map_err(|e| e.to_string())?.roots;
        match roots.iter().find(|(_, dir)| **dir == base) {
            Some((token, _)) => token.clone(),
            None => {
                let token = uuid::Uuid::new_v4().simple().to_string();
                roots.insert(token.clone(), base.clone());
                token
            }
        }
    };
    let path = relative
        .components()
        .map(|part| http::encode_segment(&part.as_os_str().to_string_lossy()))
        .collect::<Vec<_>>()
        .join("/");
    Ok(format!("http://127.0.0.1:{}/{token}/{path}", server.port))
}

/// Serves a page made by Pragma, such as a Markdown file to print, and returns its address.
#[tauri::command]
pub async fn preview_document(html: String) -> Result<String, String> {
    if html.len() > MAX_DOCUMENT_BYTES {
        return Err("The document is too large to open in the browser".to_string());
    }
    let server = server().await?;
    let token = uuid::Uuid::new_v4().simple().to_string();
    let documents = &mut server.content.lock().map_err(|e| e.to_string())?.documents;
    documents.push_back((token.clone(), html));
    while documents.len() > MAX_DOCUMENTS {
        documents.pop_front();
    }
    Ok(format!("http://127.0.0.1:{}/{token}", server.port))
}

#[cfg(test)]
mod tests;
