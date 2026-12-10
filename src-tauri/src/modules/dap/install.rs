//! Adapter installation: install specs (pip/go/GitHub release/tarball/Maven) and
//! the download + extraction of release assets into the managed adapters dir.

use serde::Serialize;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(600);

/// How an adapter is provisioned when it is missing.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InstallSpec {
    /// `python -m pip install --target <adapters>/python <package>`, outside every site-packages.
    Pip { package: &'static str },
    /// Download a pinned platform-independent `.tar.gz` release asset, verify its SHA-256 and
    /// extract it into `<adapters>/<adapter id>/`.
    GitHubTarball {
        repo: &'static str,
        tag: &'static str,
        asset: &'static str,
        sha256: &'static str,
    },
    /// Download a platform asset from a pinned GitHub release and extract it.
    GitHubRelease {
        repo: &'static str,
        tag: &'static str,
        asset_prefix: &'static str,
    },
    /// `go install <package>@<version>` into the managed adapters dir (`GOBIN`).
    GoInstall {
        package: &'static str,
        version: &'static str,
    },
    /// Download a pinned jar from Maven Central and verify its SHA-256.
    MavenJar {
        group_path: &'static str,
        artifact: &'static str,
        version: &'static str,
        sha256: &'static str,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum InstallStage {
    Downloading,
    Extracting,
    Installing,
    Done,
    Error,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DapInstallProgress {
    pub adapter_id: String,
    pub stage: InstallStage,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub percent: Option<u8>,
    pub message: String,
}

pub fn emit_progress(
    app: &AppHandle,
    adapter_id: &str,
    stage: InstallStage,
    percent: Option<u8>,
    message: impl Into<String>,
) {
    let _ = app.emit(
        "dap_install_progress",
        DapInstallProgress {
            adapter_id: adapter_id.to_string(),
            stage,
            percent,
            message: message.into(),
        },
    );
}

/// The interpreter arguments that install `package` into `target`; no system prefix is written,
/// so neither root rights nor an "externally managed" Python (PEP 668) gets in the way.
pub fn pip_target_args(package: &str, target: &Path) -> Vec<String> {
    vec![
        "-m".to_string(),
        "pip".to_string(),
        "install".to_string(),
        "--target".to_string(),
        target.to_string_lossy().to_string(),
        "--upgrade".to_string(),
        "--disable-pip-version-check".to_string(),
        package.to_string(),
    ]
}

/// The `go install` arguments for a pinned module version.
pub fn go_install_args(package: &str, version: &str) -> Vec<String> {
    vec!["install".to_string(), format!("{package}@{version}")]
}

pub fn maven_jar_name(artifact: &str, version: &str) -> String {
    format!("{artifact}-{version}.jar")
}

pub fn maven_jar_url(group_path: &str, artifact: &str, version: &str) -> String {
    format!(
        "https://repo1.maven.org/maven2/{group_path}/{artifact}/{version}/{}",
        maven_jar_name(artifact, version)
    )
}

fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

/// Download a pinned jar into `dest_dir`; a checksum mismatch deletes the file.
pub async fn install_maven_jar(
    app: &AppHandle,
    adapter_id: &str,
    group_path: &str,
    artifact: &str,
    version: &str,
    sha256: &str,
    dest_dir: &Path,
) -> Result<PathBuf, String> {
    let url = maven_jar_url(group_path, artifact, version);
    let dest = dest_dir.join(maven_jar_name(artifact, version));
    let partial = dest.with_extension("jar.part");

    emit_progress(
        app,
        adapter_id,
        InstallStage::Downloading,
        Some(0),
        format!("Downloading {artifact} {version}"),
    );
    tokio::time::timeout(
        DOWNLOAD_TIMEOUT,
        download_file(app, adapter_id, &url, &partial),
    )
    .await
    .map_err(|_| format!("Download timed out after {}s", DOWNLOAD_TIMEOUT.as_secs()))??;

    let bytes = tokio::fs::read(&partial)
        .await
        .map_err(|e| format!("Cannot read {}: {e}", partial.display()))?;
    let actual = sha256_hex(&bytes);
    if actual != sha256 {
        let _ = tokio::fs::remove_file(&partial).await;
        return Err(format!(
            "Checksum mismatch for {artifact} {version}: expected {sha256}, got {actual}"
        ));
    }
    tokio::fs::rename(&partial, &dest)
        .await
        .map_err(|e| format!("Cannot write {}: {e}", dest.display()))?;
    Ok(dest)
}

/// Platform triple used in CodeLLDB asset names, e.g. `win32-x64`.
fn platform_target() -> Result<&'static str, String> {
    let os = match std::env::consts::OS {
        "windows" => "win32",
        "linux" => "linux",
        "macos" => "darwin",
        other => return Err(format!("Unsupported OS '{other}'")),
    };
    let arch = match std::env::consts::ARCH {
        "x86_64" => "x64",
        "aarch64" => "arm64",
        other => return Err(format!("Unsupported architecture '{other}'")),
    };
    Ok(match (os, arch) {
        ("win32", "x64") => "win32-x64",
        ("linux", "x64") => "linux-x64",
        ("linux", "arm64") => "linux-arm64",
        ("darwin", "x64") => "darwin-x64",
        ("darwin", "arm64") => "darwin-arm64",
        _ => return Err(format!("Unsupported platform '{os}-{arch}'")),
    })
}

/// Asset file name for the current platform, e.g. `codelldb-win32-x64.vsix`.
pub fn github_asset_name(asset_prefix: &str) -> Result<String, String> {
    Ok(format!("{asset_prefix}-{}.vsix", platform_target()?))
}

pub fn github_download_url(repo: &str, tag: &str, asset: &str) -> String {
    format!("https://github.com/{repo}/releases/download/{tag}/{asset}")
}

async fn download_file(
    app: &AppHandle,
    adapter_id: &str,
    url: &str,
    dest: &Path,
) -> Result<(), String> {
    let response = reqwest::Client::new()
        .get(url)
        .header(reqwest::header::USER_AGENT, "pragma")
        .send()
        .await
        .map_err(|e| format!("Download failed: {e}"))?;
    if !response.status().is_success() {
        return Err(format!("Download failed: HTTP {}", response.status()));
    }
    let total = response.content_length();

    if let Some(parent) = dest.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|e| format!("Cannot create {}: {e}", parent.display()))?;
    }
    let mut file = tokio::fs::File::create(dest)
        .await
        .map_err(|e| format!("Cannot write {}: {e}", dest.display()))?;

    use futures_util::StreamExt;
    use tokio::io::AsyncWriteExt;
    let mut stream = response.bytes_stream();
    let mut downloaded: u64 = 0;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| format!("Download failed: {e}"))?;
        file.write_all(&chunk)
            .await
            .map_err(|e| format!("Cannot write {}: {e}", dest.display()))?;
        downloaded += chunk.len() as u64;
        let percent = total.map(|t| ((downloaded * 100) / t.max(1)).min(100) as u8);
        emit_progress(
            app,
            adapter_id,
            InstallStage::Downloading,
            percent,
            format!("Downloading ({})", format_size(downloaded)),
        );
    }
    file.flush()
        .await
        .map_err(|e| format!("Cannot write {}: {e}", dest.display()))?;
    Ok(())
}

fn format_size(bytes: u64) -> String {
    const MIB: u64 = 1024 * 1024;
    if bytes >= MIB {
        format!("{:.1} MB", bytes as f64 / MIB as f64)
    } else {
        format!("{:.0} KB", bytes as f64 / 1024.0)
    }
}

/// Extract a `.vsix` (zip) into `dest_dir` and mark the adapter binary and the
/// tools in its `bin` folders executable on unix: a `.vsix` keeps no file modes.
fn extract_vsix(archive: &Path, dest_dir: &Path, adapter_binary: &Path) -> Result<(), String> {
    let file = std::fs::File::open(archive)
        .map_err(|e| format!("Cannot open {}: {e}", archive.display()))?;
    let mut zip = zip::ZipArchive::new(file)
        .map_err(|e| format!("Invalid archive {}: {e}", archive.display()))?;

    for index in 0..zip.len() {
        let mut entry = zip
            .by_index(index)
            .map_err(|e| format!("Cannot read archive entry: {e}"))?;
        let Some(name) = entry.enclosed_name().map(|n| n.to_path_buf()) else {
            continue;
        };
        let target = dest_dir.join(&name);
        if entry.is_dir() {
            std::fs::create_dir_all(&target)
                .map_err(|e| format!("Cannot create {}: {e}", target.display()))?;
            continue;
        }
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Cannot create {}: {e}", parent.display()))?;
        }
        let mut out = std::fs::File::create(&target)
            .map_err(|e| format!("Cannot write {}: {e}", target.display()))?;
        std::io::copy(&mut entry, &mut out)
            .map_err(|e| format!("Cannot write {}: {e}", target.display()))?;
    }

    let binary = dest_dir.join(adapter_binary);
    if binary.is_file() {
        make_executable(&binary)?;
    }
    mark_bin_executables(dest_dir)
}

#[cfg(unix)]
fn make_executable(path: &Path) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;
    let mut permissions = std::fs::metadata(path)
        .map_err(|e| format!("Cannot stat {}: {e}", path.display()))?
        .permissions();
    if permissions.mode() & 0o111 == 0o111 {
        return Ok(());
    }
    permissions.set_mode(0o755);
    std::fs::set_permissions(path, permissions)
        .map_err(|e| format!("Cannot chmod {}: {e}", path.display()))
}

#[cfg(not(unix))]
fn make_executable(_path: &Path) -> Result<(), String> {
    Ok(())
}

/// Marks every file in a `bin` folder below `dir` executable, such as CodeLLDB's `debugserver`,
/// without which it cannot start a program on macOS.
pub fn mark_bin_executables(dir: &Path) -> Result<(), String> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Ok(());
    };
    let in_bin = dir.file_name().is_some_and(|name| name == "bin");
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            mark_bin_executables(&path)?;
        } else if in_bin && path.is_file() {
            make_executable(&path)?;
        }
    }
    Ok(())
}

/// Run a GitHub release install: download the pinned asset and extract it into
/// the managed adapters dir (`<app_data>/adapters/<adapter_id>/`).
pub async fn install_from_github(
    app: &AppHandle,
    adapter_id: &str,
    repo: &str,
    tag: &str,
    asset_prefix: &str,
    adapters_dir: &Path,
    adapter_binary: &Path,
) -> Result<(), String> {
    let asset = github_asset_name(asset_prefix)?;
    let url = github_download_url(repo, tag, &asset);
    let target_dir = adapters_dir.join(adapter_id);
    let archive_path = target_dir.join(&asset);

    emit_progress(
        app,
        adapter_id,
        InstallStage::Downloading,
        Some(0),
        format!("Downloading {asset}"),
    );
    tokio::time::timeout(
        DOWNLOAD_TIMEOUT,
        download_file(app, adapter_id, &url, &archive_path),
    )
    .await
    .map_err(|_| format!("Download timed out after {}s", DOWNLOAD_TIMEOUT.as_secs()))??;

    emit_progress(
        app,
        adapter_id,
        InstallStage::Extracting,
        None,
        "Extracting adapter".to_string(),
    );
    let binary = adapter_binary.to_path_buf();
    let archive = archive_path.clone();
    let dest = target_dir.clone();
    tokio::task::spawn_blocking(move || extract_vsix(&archive, &dest, &binary))
        .await
        .map_err(|e| format!("Extraction failed: {e}"))??;

    let _ = tokio::fs::remove_file(&archive_path).await;
    Ok(())
}

/// Download a pinned `.tar.gz` asset, check its SHA-256 and extract it into
/// `<adapters_dir>/<adapter_id>/`, replacing an older copy.
pub async fn install_tarball(
    app: &AppHandle,
    adapter_id: &str,
    url: &str,
    sha256: &str,
    adapters_dir: &Path,
) -> Result<PathBuf, String> {
    let target_dir = adapters_dir.join(adapter_id);
    let archive = adapters_dir.join(format!("{adapter_id}.tar.gz.part"));

    emit_progress(
        app,
        adapter_id,
        InstallStage::Downloading,
        Some(0),
        format!("Downloading {url}"),
    );
    tokio::time::timeout(
        DOWNLOAD_TIMEOUT,
        download_file(app, adapter_id, url, &archive),
    )
    .await
    .map_err(|_| format!("Download timed out after {}s", DOWNLOAD_TIMEOUT.as_secs()))??;

    emit_progress(
        app,
        adapter_id,
        InstallStage::Extracting,
        None,
        "Extracting adapter".to_string(),
    );
    let expected = sha256.to_string();
    let dest = target_dir.clone();
    let source = archive.clone();
    let result = tokio::task::spawn_blocking(move || verify_and_extract(&source, &expected, &dest))
        .await
        .map_err(|e| format!("Extraction failed: {e}"))?;
    let _ = tokio::fs::remove_file(&archive).await;
    result.map(|()| target_dir)
}

/// Checks the archive's SHA-256, then unpacks it; a mismatch leaves the old copy in place.
fn verify_and_extract(archive: &Path, sha256: &str, dest_dir: &Path) -> Result<(), String> {
    let bytes =
        std::fs::read(archive).map_err(|e| format!("Cannot read {}: {e}", archive.display()))?;
    let actual = sha256_hex(&bytes);
    if actual != sha256 {
        return Err(format!(
            "Checksum mismatch: expected {sha256}, got {actual}"
        ));
    }
    if dest_dir.exists() {
        std::fs::remove_dir_all(dest_dir)
            .map_err(|e| format!("Cannot replace {}: {e}", dest_dir.display()))?;
    }
    std::fs::create_dir_all(dest_dir)
        .map_err(|e| format!("Cannot create {}: {e}", dest_dir.display()))?;
    // `unpack` refuses entries that would land outside `dest_dir`.
    tar::Archive::new(flate2::read::GzDecoder::new(bytes.as_slice()))
        .unpack(dest_dir)
        .map_err(|e| format!("Cannot extract {}: {e}", archive.display()))
}

/// Directory of the codelldb binary inside an extracted vsix.
pub fn codelldb_binary_relative() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        PathBuf::from("extension/adapter/codelldb.exe")
    }
    #[cfg(not(target_os = "windows"))]
    {
        PathBuf::from("extension/adapter/codelldb")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pip_installs_into_the_target_folder() {
        let target = Path::new("/adapters/python");
        let args = pip_target_args("debugpy", target);
        assert_eq!(args[..3], ["-m", "pip", "install"]);
        let at = args.iter().position(|a| a == "--target").unwrap();
        assert_eq!(Path::new(&args[at + 1]), target);
        assert_eq!(args.last().unwrap(), "debugpy");
    }

    #[test]
    fn go_install_pins_the_version() {
        assert_eq!(
            go_install_args("github.com/go-delve/delve/cmd/dlv", "v1.27.2"),
            ["install", "github.com/go-delve/delve/cmd/dlv@v1.27.2"]
        );
    }

    #[test]
    fn maven_url_follows_the_repository_layout() {
        assert_eq!(
            maven_jar_url("com/microsoft/java", "com.microsoft.java.debug.plugin", "0.53.1"),
            "https://repo1.maven.org/maven2/com/microsoft/java/com.microsoft.java.debug.plugin/0.53.1/com.microsoft.java.debug.plugin-0.53.1.jar"
        );
    }

    #[test]
    fn sha256_hex_matches_a_known_digest() {
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn asset_name_matches_current_platform() {
        let name = github_asset_name("codelldb").unwrap();
        let expected = match (std::env::consts::OS, std::env::consts::ARCH) {
            ("windows", "x86_64") => "codelldb-win32-x64.vsix",
            ("linux", "x86_64") => "codelldb-linux-x64.vsix",
            ("linux", "aarch64") => "codelldb-linux-arm64.vsix",
            ("macos", "x86_64") => "codelldb-darwin-x64.vsix",
            ("macos", "aarch64") => "codelldb-darwin-arm64.vsix",
            _ => panic!("unsupported test platform"),
        };
        assert_eq!(name, expected);
    }

    #[test]
    fn download_url_uses_pinned_tag() {
        let url = github_download_url("vadimcn/codelldb", "v1.11.5", "codelldb-win32-x64.vsix");
        assert_eq!(
            url,
            "https://github.com/vadimcn/codelldb/releases/download/v1.11.5/codelldb-win32-x64.vsix"
        );
    }

    #[test]
    fn codelldb_binary_path_is_inside_extension_dir() {
        let path = codelldb_binary_relative();
        assert!(path.starts_with("extension/adapter"));
        #[cfg(target_os = "windows")]
        assert!(path.ends_with("codelldb.exe"));
        #[cfg(not(target_os = "windows"))]
        assert!(path.ends_with("codelldb"));
    }

    fn tarball(entries: &[(&str, &str)]) -> Vec<u8> {
        let mut builder = tar::Builder::new(flate2::write::GzEncoder::new(
            Vec::new(),
            flate2::Compression::default(),
        ));
        for (path, text) in entries {
            let mut header = tar::Header::new_gnu();
            header.set_size(text.len() as u64);
            header.set_mode(0o644);
            header.set_cksum();
            builder
                .append_data(&mut header, path, text.as_bytes())
                .unwrap();
        }
        builder.into_inner().unwrap().finish().unwrap()
    }

    #[test]
    fn a_verified_tarball_replaces_the_old_copy() {
        let dir = tempfile::tempdir().unwrap();
        let archive = dir.path().join("node.tar.gz.part");
        let bytes = tarball(&[("js-debug/src/dapDebugServer.js", "// server")]);
        std::fs::write(&archive, &bytes).unwrap();
        let dest = dir.path().join("node");
        std::fs::create_dir_all(dest.join("old")).unwrap();

        verify_and_extract(&archive, &sha256_hex(&bytes), &dest).unwrap();

        assert!(dest.join("js-debug/src/dapDebugServer.js").is_file());
        assert!(!dest.join("old").exists());
    }

    #[test]
    fn a_tarball_with_the_wrong_checksum_is_not_extracted() {
        let dir = tempfile::tempdir().unwrap();
        let archive = dir.path().join("node.tar.gz.part");
        std::fs::write(&archive, tarball(&[("a.js", "x")])).unwrap();
        let dest = dir.path().join("node");
        std::fs::create_dir_all(dest.join("old")).unwrap();

        let result = verify_and_extract(&archive, &"0".repeat(64), &dest);

        assert!(result.unwrap_err().contains("Checksum mismatch"));
        assert!(dest.join("old").exists(), "the old copy stays");
    }

    #[cfg(unix)]
    #[test]
    fn tools_in_bin_folders_become_executable() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let bin = dir.path().join("extension/lldb/bin");
        std::fs::create_dir_all(&bin).unwrap();
        std::fs::write(bin.join("debugserver"), "").unwrap();
        std::fs::write(dir.path().join("extension/readme.md"), "").unwrap();
        let mode = |path: &Path| std::fs::metadata(path).unwrap().permissions().mode() & 0o777;

        mark_bin_executables(dir.path()).unwrap();

        assert_eq!(mode(&bin.join("debugserver")), 0o755);
        assert_eq!(mode(&dir.path().join("extension/readme.md")) & 0o111, 0);
    }
}
