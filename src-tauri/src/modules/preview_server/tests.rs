use std::collections::HashSet;
use std::net::Ipv4Addr;
use std::time::Duration;

use tokio::io::{AsyncReadExt, AsyncWriteExt};

use super::site::{parse_range, with_client, Target};
use super::watch::{event_for, LiveEvent};
use super::*;

fn site() -> (tempfile::TempDir, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let root = std::fs::canonicalize(dir.path()).unwrap().join("site");
    std::fs::create_dir_all(root.join("css")).unwrap();
    std::fs::write(
        root.join("index.html"),
        "<html><body><link rel=stylesheet href=css/app.css></body></html>",
    )
    .unwrap();
    std::fs::write(root.join("css/app.css"), "body { color: red }").unwrap();
    std::fs::write(root.join("my page.html"), "spaced").unwrap();
    std::fs::write(root.join(".env"), "SECRET=1").unwrap();
    std::fs::write(dir.path().join("secret.txt"), "outside").unwrap();
    (dir, root)
}

/// The servers outlive a test, so every test runs on the app's runtime instead of one of its own.
fn run<T>(future: impl std::future::Future<Output = T>) -> T {
    tauri::async_runtime::block_on(future)
}

/// Live servers look for free ports, so tests that expect one take turns.
static PORTS: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

async fn connect(url: &str, headers: &str) -> tokio::net::TcpStream {
    let rest = url.strip_prefix("http://").unwrap();
    let (host, path) = rest.split_once('/').unwrap();
    let address = host.replace("localhost", "127.0.0.1");
    let mut stream = tokio::net::TcpStream::connect(address).await.unwrap();
    let host = if headers.contains("Host:") {
        String::new()
    } else {
        format!("Host: {host}\r\n")
    };
    stream
        .write_all(format!("GET /{path} HTTP/1.1\r\n{host}{headers}\r\n").as_bytes())
        .await
        .unwrap();
    stream
}

async fn get_with(url: &str, headers: &str) -> String {
    let mut response = String::new();
    connect(url, headers)
        .await
        .read_to_string(&mut response)
        .await
        .unwrap();
    response
}

async fn get(url: &str) -> String {
    get_with(url, "").await
}

#[test]
fn finds_files_inside_the_folder_and_nothing_outside() {
    let (dir, root) = site();
    let open = Site::new(root.clone(), false, false);
    assert_eq!(
        open.resolve("css/app.css"),
        Target::File(root.join("css/app.css"))
    );
    assert_eq!(open.resolve(""), Target::File(root.join("index.html")));
    assert_eq!(
        open.resolve("my%20page.html"),
        Target::File(root.join("my page.html"))
    );
    assert_eq!(open.resolve("css"), Target::Redirect);
    assert_eq!(open.resolve("css/"), Target::Folder(root.join("css")));
    assert!(dir.path().join("secret.txt").is_file());
    for outside in [
        "../secret.txt",
        "%2e%2e/secret.txt",
        "css/../../secret.txt",
        "/etc/passwd",
        "missing.css",
    ] {
        assert_eq!(open.resolve(outside), Target::Missing, "{outside}");
    }

    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(dir.path().join("secret.txt"), root.join("link.txt")).unwrap();
        assert_eq!(open.resolve("link.txt"), Target::Missing);
    }

    let live = Site::new(root.clone(), false, true);
    assert_eq!(open.resolve(".env"), Target::File(root.join(".env")));
    assert_eq!(live.resolve(".env"), Target::Missing);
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

#[test]
fn the_script_goes_to_the_end_of_the_body() {
    let tag = "<script src=\"/t/__pragma/live.js\"></script>";
    let page = |html: &str| String::from_utf8(with_client(html.into(), "/t")).unwrap();
    assert_eq!(page("<p>a</p></BODY>"), format!("<p>a</p>{tag}</BODY>"));
    assert_eq!(page("<p>a</p>"), format!("<p>a</p>{tag}"));
}

#[test]
fn ranges_stay_inside_the_file() {
    assert_eq!(parse_range("bytes=0-3", 10), Some((0, 4)));
    assert_eq!(parse_range("bytes=4-", 10), Some((4, 10)));
    assert_eq!(parse_range("bytes=-3", 10), Some((7, 10)));
    assert_eq!(parse_range("bytes=5-99", 10), Some((5, 10)));
    assert_eq!(parse_range("bytes=10-", 10), None);
    assert_eq!(parse_range("lines=1-2", 10), None);
}

#[test]
fn only_stylesheets_are_swapped_and_unrelated_files_do_nothing() {
    let root = Path::new("/p");
    let event = |paths: &[&str]| {
        let paths: HashSet<PathBuf> = paths.iter().map(PathBuf::from).collect();
        event_for(root, &paths)
    };
    assert_eq!(event(&["/p/a.css"]), Some(LiveEvent::Css));
    assert_eq!(
        event(&["/p/a.css", "/p/.a.css.1.tmp"]),
        Some(LiveEvent::Css)
    );
    assert_eq!(
        event(&["/p/a.css", "/p/index.html"]),
        Some(LiveEvent::Reload)
    );
    assert_eq!(event(&["/p/notes.md", "/p/out.log"]), None);
    assert_eq!(event(&["/p/node_modules/x/i.js", "/p/.git/a.js"]), None);
}

#[test]
fn only_the_servers_own_names_are_answered() {
    use super::live::is_own_host;
    let ip = Some(Ipv4Addr::new(192, 168, 1, 5));
    assert!(is_own_host(Some("localhost:5500"), 5500, None));
    assert!(is_own_host(Some("192.168.1.5:5500"), 5500, ip));
    assert!(!is_own_host(Some("192.168.1.5:5500"), 5500, None));
    assert!(!is_own_host(Some("evil.example:5500"), 5500, ip));
    assert!(!is_own_host(Some("localhost:80"), 5500, None));
    assert!(!is_own_host(None, 5500, None));
}

#[test]
fn a_page_loads_its_stylesheet_over_http() {
    run(async {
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
        assert!(html.contains("/__pragma/live.js\"></script></body>"));
        assert!(get(&page.replace("index.html", "__pragma/live.js"))
            .await
            .contains("EventSource"));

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
    run(async {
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

#[test]
fn a_live_server_keeps_its_port_and_follows_its_settings() {
    run(async {
        let _turn = PORTS.lock().await;
        let (_dir, root) = site();
        let name = root.to_string_lossy().to_string();
        let info = live::start(&name, None, false, false).await.unwrap();
        assert_eq!(info.url, format!("http://localhost:{}/", info.port));
        assert!(info.network_url.is_none());
        assert!(get(&info.url).await.contains("live.js"));

        let redirect = get(&format!("{}css", info.url)).await;
        assert!(redirect.starts_with("HTTP/1.1 301"));
        assert!(redirect.contains("Location: /css/"));
        let listing = get(&format!("{}css/", info.url)).await;
        assert!(listing.contains("<a href=\"app.css\">app.css</a>"));
        let part = get_with(&format!("{}css/app.css", info.url), "Range: bytes=0-3\r\n").await;
        assert!(part.starts_with("HTTP/1.1 206") && part.ends_with("\r\n\r\nbody"));
        assert!(part.contains("Content-Range: bytes 0-3/19"));
        assert!(get(&format!("{}.env", info.url))
            .await
            .starts_with("HTTP/1.1 404"));
        assert!(get_with(&info.url, "Host: evil.example\r\n")
            .await
            .starts_with("HTTP/1.1 403"));

        let route = format!("{}app/settings", info.url);
        let accept = "Accept: text/html\r\n";
        assert!(get_with(&route, accept).await.starts_with("HTTP/1.1 404"));
        let same = live::start(&name, None, false, true).await.unwrap();
        assert_eq!(same.port, info.port);
        assert!(get_with(&route, accept).await.starts_with("HTTP/1.1 200"));
        assert!(get(&route).await.starts_with("HTTP/1.1 404"));

        // Stopping and starting right away gives the same port, every time.
        for _ in 0..20 {
            live::stop(&name).await;
            let again = live::start(&name, Some(info.port), false, false).await;
            assert_eq!(again.unwrap().port, info.port);
        }
        live::stop(&name).await;
        assert!(!live::list().await.iter().any(|server| server.root == name));
        let again = live::start(&name, Some(info.port), false, false)
            .await
            .unwrap();
        assert_eq!(again.port, info.port);
        live::stop(&name).await;
    });
}

/// A process that is being forked holds every open port until it runs its program, also one that
/// was just closed here.
#[cfg(unix)]
#[test]
fn a_live_server_keeps_its_port_while_processes_start() {
    use std::os::unix::process::CommandExt;
    use std::sync::atomic::{AtomicBool, Ordering};
    run(async {
        let _turn = PORTS.lock().await;
        let (_dir, root) = site();
        let name = root.to_string_lossy().to_string();
        let done = std::sync::Arc::new(AtomicBool::new(false));
        let starters: Vec<_> = (0..4)
            .map(|_| {
                let done = done.clone();
                std::thread::spawn(move || {
                    while !done.load(Ordering::Relaxed) {
                        let mut command = std::process::Command::new("/usr/bin/true");
                        // With a hook the process is forked, as terminals are.
                        unsafe { command.pre_exec(|| Ok(())) };
                        let _ = command.output();
                    }
                })
            })
            .collect();
        let port = live::start(&name, None, false, false).await.unwrap().port;
        let mut ports = Vec::new();
        for _ in 0..60 {
            live::stop(&name).await;
            let again = live::start(&name, Some(port), false, false).await;
            ports.push(again.unwrap().port);
        }
        live::stop(&name).await;
        done.store(true, Ordering::Relaxed);
        for starter in starters {
            starter.join().unwrap();
        }
        assert!(ports.iter().all(|item| *item == port), "{ports:?}");
    });
}

#[test]
fn open_pages_hear_of_changes() {
    run(async {
        let _turn = PORTS.lock().await;
        let (_dir, root) = site();
        let name = root.to_string_lossy().to_string();
        let info = live::start(&name, None, false, false).await.unwrap();
        let mut events = connect(&format!("{}__pragma/events", info.url), "").await;
        let mut seen = String::new();
        let mut buf = [0u8; 1024];
        // FSEvents can still report the files written before watching began.
        tokio::time::sleep(Duration::from_millis(700)).await;
        std::fs::write(root.join("css/app.css"), "body { color: blue }").unwrap();
        let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
        while !seen.contains("event: css") && tokio::time::Instant::now() < deadline {
            if let Ok(Ok(n)) =
                tokio::time::timeout(Duration::from_secs(1), events.read(&mut buf)).await
            {
                seen.push_str(&String::from_utf8_lossy(&buf[..n]));
            }
        }
        assert!(seen.contains("Content-Type: text/event-stream"), "{seen}");
        assert!(seen.contains("event: css"), "{seen}");
        live::stop(&name).await;
        // Stopping ends the open connection instead of leaving it waiting.
        let end = tokio::time::timeout(Duration::from_secs(5), async {
            while events.read(&mut buf).await.is_ok_and(|n| n > 0) {}
        });
        assert!(end.await.is_ok());
    });
}
