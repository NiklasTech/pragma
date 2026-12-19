use std::collections::HashMap;

use tokio::io::{AsyncReadExt, AsyncWriteExt};

use super::http::resolve;
use super::*;

fn site() -> (tempfile::TempDir, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let root = std::fs::canonicalize(dir.path()).unwrap().join("site");
    std::fs::create_dir_all(root.join("css")).unwrap();
    std::fs::write(
        root.join("index.html"),
        "<link rel=stylesheet href=css/app.css>",
    )
    .unwrap();
    std::fs::write(root.join("css/app.css"), "body { color: red }").unwrap();
    std::fs::write(root.join("my page.html"), "spaced").unwrap();
    std::fs::write(dir.path().join("secret.txt"), "outside").unwrap();
    (dir, root)
}

#[test]
fn serves_files_inside_the_folder_and_nothing_outside() {
    let (dir, root) = site();
    let roots = HashMap::from([("t".to_string(), root.clone())]);
    assert_eq!(
        resolve(&roots, "/t/css/app.css?v=2"),
        Some(root.join("css/app.css"))
    );
    assert_eq!(resolve(&roots, "/t/"), Some(root.join("index.html")));
    assert_eq!(
        resolve(&roots, "/t/my%20page.html"),
        Some(root.join("my page.html"))
    );
    assert!(dir.path().join("secret.txt").is_file());
    assert_eq!(resolve(&roots, "/t/../secret.txt"), None);
    assert_eq!(resolve(&roots, "/t/%2e%2e/secret.txt"), None);
    assert_eq!(resolve(&roots, "/t//etc/passwd"), None);
    assert_eq!(resolve(&roots, "/other/index.html"), None);
    assert_eq!(resolve(&roots, "/t/missing.css"), None);

    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(dir.path().join("secret.txt"), root.join("link.txt")).unwrap();
        assert_eq!(resolve(&roots, "/t/link.txt"), None);
    }
}

#[test]
fn a_file_in_the_project_is_served_from_the_project() {
    let file = Path::new("/p/docs/a.md");
    assert_eq!(
        serve_root(file, Some(Path::new("/p"))),
        Some(PathBuf::from("/p"))
    );
    assert_eq!(
        serve_root(file, Some(Path::new("/other"))),
        Some(PathBuf::from("/p/docs"))
    );
    assert_eq!(serve_root(file, None), Some(PathBuf::from("/p/docs")));
}

async fn get(url: &str) -> String {
    let rest = url.strip_prefix("http://").unwrap();
    let (host, path) = rest.split_once('/').unwrap();
    let mut stream = tokio::net::TcpStream::connect(host).await.unwrap();
    stream
        .write_all(format!("GET /{path} HTTP/1.1\r\nHost: {host}\r\n\r\n").as_bytes())
        .await
        .unwrap();
    let mut response = String::new();
    stream.read_to_string(&mut response).await.unwrap();
    response
}

#[test]
fn a_page_loads_its_stylesheet_over_http() {
    // The server outlives a test, so it needs the app's runtime instead of one per test.
    tauri::async_runtime::block_on(async {
        let (_dir, root) = site();
        let page = preview_url(
            root.join("index.html").to_string_lossy().to_string(),
            Some(root.to_string_lossy().to_string()),
        )
        .await
        .unwrap();
        assert!(page.starts_with("http://127.0.0.1:"));
        assert!(page.ends_with("/index.html"));

        let html = get(&page).await;
        assert!(html.starts_with("HTTP/1.1 200 OK"));
        assert!(html.contains("Content-Type: text/html; charset=utf-8"));

        let css = get(&page.replace("index.html", "css/app.css")).await;
        assert!(css.contains("Content-Type: text/css; charset=utf-8"));
        assert!(css.ends_with("body { color: red }"));

        assert!(get(&page.replace("index.html", "../secret.txt"))
            .await
            .starts_with("HTTP/1.1 404"));
    });
}

#[test]
fn a_made_page_is_served_and_old_ones_are_dropped() {
    // The server outlives a test, so it needs the app's runtime instead of one per test.
    tauri::async_runtime::block_on(async {
        let first = preview_document("<p>first</p>".to_string()).await.unwrap();
        let response = get(&first).await;
        assert!(response.starts_with("HTTP/1.1 200 OK"));
        assert!(response.contains("Content-Type: text/html; charset=utf-8"));
        assert!(response.ends_with("<p>first</p>"));

        for _ in 0..MAX_DOCUMENTS {
            preview_document("next".to_string()).await.unwrap();
        }
        assert!(get(&first).await.starts_with("HTTP/1.1 404"));
    });
}
