//! A local web server for file previews, so an HTML page loads its CSS, scripts and images like
//! in a browser, and a Markdown preview its relative images. It listens on 127.0.0.1 only and
//! serves a folder under a random token, never anything outside that folder.

mod http;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use tokio::sync::OnceCell;

struct PreviewServer {
    port: u16,
    roots: Arc<Mutex<HashMap<String, PathBuf>>>,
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
            let roots = Arc::new(Mutex::new(HashMap::new()));
            tauri::async_runtime::spawn(http::serve(listener, Arc::clone(&roots)));
            Ok(PreviewServer { port, roots })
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
        let mut roots = server.roots.lock().map_err(|e| e.to_string())?;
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

#[cfg(test)]
mod tests;
