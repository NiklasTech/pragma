//! Local web servers for pages and documents, so they load their files like in a browser and
//! follow every change on disk. Previews are served on 127.0.0.1 under a random token; a live
//! server (`live`) gives a folder an address of its own. Nothing outside a folder is served.

mod http;
pub mod live;
mod site;
mod watch;

use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use tokio::net::{TcpListener, TcpStream};
use tokio::sync::OnceCell;

use http::{Request, HTML, TEXT};
use site::Site;

const MAX_DOCUMENTS: usize = 8;
const MAX_DOCUMENT_BYTES: usize = 64 * 1024 * 1024;

/// What the preview server answers with: folders, and single pages Pragma made itself, by token.
#[derive(Default)]
struct Content {
    sites: HashMap<String, Arc<Site>>,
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
            let listener = TcpListener::bind(("127.0.0.1", 0))
                .await
                .map_err(|e| format!("Cannot start the preview server: {e}"))?;
            let port = listener
                .local_addr()
                .map_err(|e| format!("Cannot start the preview server: {e}"))?
                .port();
            let content = Arc::new(Mutex::new(Content::default()));
            tauri::async_runtime::spawn(accept_loop(listener, Arc::clone(&content)));
            Ok(PreviewServer { port, content })
        })
        .await
}

async fn accept_loop(listener: TcpListener, content: Arc<Mutex<Content>>) {
    loop {
        let Ok((stream, _)) = listener.accept().await else {
            continue;
        };
        let content = Arc::clone(&content);
        tauri::async_runtime::spawn(async move {
            let _ = answer(stream, content).await;
        });
    }
}

async fn answer(mut stream: TcpStream, content: Arc<Mutex<Content>>) -> std::io::Result<()> {
    let Some(request) = Request::read(&mut stream).await? else {
        return Ok(());
    };
    let rest = request.path.trim_start_matches('/').to_string();
    let (token, path) = rest.split_once('/').unwrap_or((&rest, ""));
    let (document, site) = {
        let content = content.lock().map_err(|_| std::io::Error::other("lock"))?;
        let document = content
            .documents
            .iter()
            .find(|(id, _)| id == token)
            .map(|(_, html)| html.clone());
        (document, content.sites.get(token).cloned())
    };
    match (document, site) {
        (Some(html), _) => http::send(&mut stream, &request, 200, HTML, html.as_bytes()).await,
        (None, Some(site)) => {
            site.serve(&mut stream, &request, &format!("/{token}"), path)
                .await
        }
        (None, None) => http::send(&mut stream, &request, 404, TEXT, b"Not found").await,
    }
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
        let sites = &mut server.content.lock().map_err(|e| e.to_string())?.sites;
        match sites.iter().find(|(_, site)| site.root() == base) {
            Some((token, _)) => token.clone(),
            None => {
                let token = uuid::Uuid::new_v4().simple().to_string();
                let site = Site::new(base.clone(), false, false);
                sites.insert(token.clone(), Arc::new(site));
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
