//! Live servers the user starts for a folder: a port that stays the same, so the address also
//! works in a browser and, when asked for, on other devices in the network.

use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, TcpStream as StdTcpStream, UdpSocket};
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{async_runtime::JoinHandle, AppHandle, Emitter};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::Mutex;
use tokio_util::sync::CancellationToken;

use super::http::{send, Request, TEXT};
use super::site::Site;

const CHANGED_EVENT: &str = "live-servers-changed";
const FIRST_PORT: u16 = 5500;
const PORTS_TO_TRY: u16 = 100;
const PROBE_TIMEOUT: Duration = Duration::from_millis(100);
/// How long a server waits for the port it had before it takes another.
const WAIT_FOR_PORT: Duration = Duration::from_millis(500);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveServerInfo {
    /// The served folder as the app names it.
    pub root: String,
    pub port: u16,
    pub url: String,
    pub spa: bool,
    /// The address for other devices while the server is open to the network.
    pub network_url: Option<String>,
    /// That address as a QR code (SVG).
    pub network_qr: Option<String>,
}

struct Running {
    info: LiveServerInfo,
    site: Arc<Site>,
    stop: CancellationToken,
    listening: JoinHandle<()>,
}

impl Running {
    /// Ends the server and returns once its port is free again, so a restart can have it back.
    async fn end(self) {
        self.stop.cancel();
        let _ = self.listening.await;
    }
}

fn servers() -> &'static Mutex<HashMap<PathBuf, Running>> {
    static SERVERS: OnceLock<Mutex<HashMap<PathBuf, Running>>> = OnceLock::new();
    SERVERS.get_or_init(Mutex::default)
}

/// This computer's address in the local network. Connecting a UDP socket sends nothing; it only
/// lets the system pick the interface.
fn network_address() -> Option<Ipv4Addr> {
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).ok()?;
    socket.connect((Ipv4Addr::new(192, 0, 2, 1), 9)).ok()?;
    match socket.local_addr().ok()?.ip() {
        IpAddr::V4(ip) if !ip.is_loopback() && !ip.is_unspecified() => Some(ip),
        _ => None,
    }
}

/// Another program can hold a port on an address our bind does not collide with, so ask first.
/// Browsers try IPv6 first for `localhost`, so a program there would answer in our place.
fn port_answers(port: u16) -> bool {
    [
        IpAddr::from(Ipv4Addr::LOCALHOST),
        IpAddr::from(Ipv6Addr::LOCALHOST),
    ]
    .into_iter()
    .any(|ip| StdTcpStream::connect_timeout(&(ip, port).into(), PROBE_TIMEOUT).is_ok())
}

async fn listen(address: Ipv4Addr, port: u16) -> Option<TcpListener> {
    if port_answers(port) {
        return None;
    }
    TcpListener::bind((address, port)).await.ok()
}

async fn bind(preferred: Option<u16>, network: bool) -> Result<(TcpListener, u16), String> {
    let address = if network {
        Ipv4Addr::UNSPECIFIED
    } else {
        Ipv4Addr::LOCALHOST
    };
    if let Some(port) = preferred.filter(|port| *port >= 1024) {
        // A process that is being forked, such as a terminal, holds every port of Pragma until its
        // program runs, also one closed just now. So a busy port can be free a moment later.
        let deadline = Instant::now() + WAIT_FOR_PORT;
        loop {
            if let Some(listener) = listen(address, port).await {
                return Ok((listener, port));
            }
            if Instant::now() >= deadline {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }
    for port in FIRST_PORT..FIRST_PORT + PORTS_TO_TRY {
        if let Some(listener) = listen(address, port).await {
            return Ok((listener, port));
        }
    }
    Err(format!(
        "No free port from {FIRST_PORT} to {}",
        FIRST_PORT + PORTS_TO_TRY - 1
    ))
}

/// Answers only to the server's own names, so a website cannot reach it through a DNS trick.
pub(super) fn is_own_host(host: Option<&str>, port: u16, network: Option<Ipv4Addr>) -> bool {
    let Some((name, given)) = host.and_then(|host| host.rsplit_once(':')) else {
        return false;
    };
    let known = matches!(name, "localhost" | "127.0.0.1" | "[::1]")
        || network.is_some_and(|ip| ip.to_string() == name);
    known && given.parse() == Ok(port)
}

async fn answer(
    mut stream: TcpStream,
    site: Arc<Site>,
    port: u16,
    network: Option<Ipv4Addr>,
) -> std::io::Result<()> {
    let Some(request) = Request::read(&mut stream).await? else {
        return Ok(());
    };
    if !is_own_host(request.header("host"), port, network) {
        return send(&mut stream, &request, 403, TEXT, b"Unknown host").await;
    }
    let path = request.path.trim_start_matches('/').to_string();
    site.serve(&mut stream, &request, "", &path).await
}

async fn accept_loop(
    listener: TcpListener,
    site: Arc<Site>,
    port: u16,
    network: Option<Ipv4Addr>,
    stop: CancellationToken,
) {
    loop {
        let accepted = tokio::select! {
            () = stop.cancelled() => return,
            accepted = listener.accept() => accepted,
        };
        let Ok((stream, _)) = accepted else {
            tokio::time::sleep(Duration::from_millis(50)).await;
            continue;
        };
        let (site, stop) = (Arc::clone(&site), stop.clone());
        tauri::async_runtime::spawn(async move {
            tokio::select! {
                () = stop.cancelled() => {}
                _ = answer(stream, site, port, network) => {}
            }
        });
    }
}

fn qr_svg(url: &str) -> Option<String> {
    let code = qrcode::QrCode::new(url.as_bytes()).ok()?;
    Some(
        code.render::<qrcode::render::svg::Color>()
            .min_dimensions(180, 180)
            .build(),
    )
}

fn folder(root: &str) -> Result<PathBuf, String> {
    let path = Path::new(root);
    if !path.is_absolute() {
        return Err("The folder's path must be absolute".to_string());
    }
    let path = std::fs::canonicalize(path).map_err(|e| format!("Cannot serve {root}: {e}"))?;
    if !path.is_dir() {
        return Err(format!("{root} is not a folder"));
    }
    Ok(path)
}

/// Starts a server for the folder, or brings the running one to the given settings.
pub(super) async fn start(
    root: &str,
    port: Option<u16>,
    network: bool,
    spa: bool,
) -> Result<LiveServerInfo, String> {
    let path = folder(root)?;
    let mut servers = servers().lock().await;
    let mut preferred = port;
    if let Some(running) = servers.get_mut(&path) {
        if running.info.network_url.is_some() == network {
            running.site.set_spa(spa);
            running.info.spa = spa;
            return Ok(running.info.clone());
        }
        preferred = Some(running.info.port);
    }
    let ip = if network {
        Some(network_address().ok_or("This computer is not connected to a network")?)
    } else {
        None
    };
    if let Some(old) = servers.remove(&path) {
        old.end().await;
    }

    let (listener, port) = bind(preferred, network).await?;
    let site = Arc::new(Site::new(path.clone(), spa, true));
    let stop = CancellationToken::new();
    let listening = tauri::async_runtime::spawn(accept_loop(
        listener,
        Arc::clone(&site),
        port,
        ip,
        stop.clone(),
    ));
    let network_url = ip.map(|ip| format!("http://{ip}:{port}/"));
    let info = LiveServerInfo {
        root: root.to_string(),
        port,
        url: format!("http://localhost:{port}/"),
        spa,
        network_qr: network_url.as_deref().and_then(qr_svg),
        network_url,
    };
    servers.insert(
        path,
        Running {
            info: info.clone(),
            site,
            stop,
            listening,
        },
    );
    Ok(info)
}

pub(super) async fn stop(root: &str) {
    let mut servers = servers().lock().await;
    // The folder may be gone by now, so the name it was started with counts too.
    let key = folder(root).ok().filter(|path| servers.contains_key(path));
    let key = key.or_else(|| {
        servers
            .iter()
            .find(|(_, running)| running.info.root == root)
            .map(|(path, _)| path.clone())
    });
    if let Some(running) = key.and_then(|path| servers.remove(&path)) {
        running.end().await;
    }
}

pub(super) async fn list() -> Vec<LiveServerInfo> {
    let servers = servers().lock().await;
    let mut infos: Vec<_> = servers
        .values()
        .map(|running| running.info.clone())
        .collect();
    infos.sort_by_key(|info| info.port);
    infos
}

async fn announce(app: &AppHandle) {
    if let Err(e) = app.emit(CHANGED_EVENT, list().await) {
        log::warn!("failed to announce live servers: {e}");
    }
}

#[tauri::command]
pub async fn live_server_start(
    app: AppHandle,
    root: String,
    port: Option<u16>,
    network: bool,
    spa: bool,
) -> Result<LiveServerInfo, String> {
    let info = start(&root, port, network, spa).await?;
    announce(&app).await;
    Ok(info)
}

#[tauri::command]
pub async fn live_server_stop(app: AppHandle, root: String) -> Result<(), String> {
    stop(&root).await;
    announce(&app).await;
    Ok(())
}

#[tauri::command]
pub async fn live_server_list() -> Result<Vec<LiveServerInfo>, String> {
    Ok(list().await)
}
