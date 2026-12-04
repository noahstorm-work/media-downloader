use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter};
use tokio::io::AsyncWriteExt;

use crate::engine::sidecar::bin_dir;

/// ffmpeg and ffprobe builds offered by the one-click setup.
///
/// yt-dlp ships with the app, but ffmpeg is too large to put in every
/// installer. The app downloads these exact builds on demand and checks the
/// SHA-256 that GitHub records for each release asset before using them.
const RELEASE: &str = "https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1";

struct Asset {
    /// Name of the release asset.
    name: &'static str,
    /// File name inside the app's bin folder.
    file: &'static str,
    sha256: &'static str,
}

fn assets_for(os: &str, arch: &str) -> Option<[Asset; 2]> {
    let (ffmpeg, ffprobe) = match (os, arch) {
        ("windows", "x86_64") => ("ffmpeg-win32-x64", "ffprobe-win32-x64"),
        ("macos", "aarch64") => ("ffmpeg-darwin-arm64", "ffprobe-darwin-arm64"),
        ("macos", "x86_64") => ("ffmpeg-darwin-x64", "ffprobe-darwin-x64"),
        ("linux", "x86_64") => ("ffmpeg-linux-x64", "ffprobe-linux-x64"),
        ("linux", "aarch64") => ("ffmpeg-linux-arm64", "ffprobe-linux-arm64"),
        _ => return None,
    };

    Some([
        Asset {
            name: ffmpeg,
            file: "ffmpeg",
            sha256: match (os, arch) {
                ("windows", "x86_64") => {
                    "04e1307997530f9cf2fe35cba2ca7e8875ca91da02f89d6c7243df819c94ad00"
                }
                ("macos", "aarch64") => {
                    "a90e3db6a3fd35f6074b013f948b1aa45b31c6375489d39e572bea3f18336584"
                }
                ("macos", "x86_64") => {
                    "ebdddc936f61e14049a2d4b549a412b8a40deeff6540e58a9f2a2da9e6b18894"
                }
                ("linux", "x86_64") => {
                    "e7e7fb30477f717e6f55f9180a70386c62677ef8a4d4d1a5d948f4098aa3eb99"
                }
                _ => "6bb182d0d75d23028db82e9e4f723ca69b853d055698486e6984ddb2c06fb8ce",
            },
        },
        Asset {
            name: ffprobe,
            file: "ffprobe",
            sha256: match (os, arch) {
                ("windows", "x86_64") => {
                    "3a7e2dc003dc2cd1472827e4c7c4f056ae1ae0ae7c5bbc580c99b49827351ba4"
                }
                ("macos", "aarch64") => {
                    "bb2db6f5d8cef919da12fbf592119a987202a8c060a886f3cab091f9cab90b64"
                }
                ("macos", "x86_64") => {
                    "fa3add0ce901f7241abe0dfc0155d958fc834aca3f8ce61f87cc712ae669c1e0"
                }
                ("linux", "x86_64") => {
                    "4f231a1960d83e403d08f7971e271707bec278a9ae18e21b8b5b03186668450d"
                }
                _ => "d17ae9b4c297d48e2521ba14e417bb0537c6ff77c584cdbcd6bb0d8d0307a2e8",
            },
        },
    ])
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct InstallProgress {
    engine: String,
    downloaded: u64,
    total: Option<u64>,
}

static INSTALLING: AtomicBool = AtomicBool::new(false);

struct InstallGuard;

impl InstallGuard {
    fn acquire() -> Result<Self, String> {
        if INSTALLING.swap(true, Ordering::SeqCst) {
            return Err("An engine install is already running.".to_string());
        }
        Ok(Self)
    }
}

impl Drop for InstallGuard {
    fn drop(&mut self) {
        INSTALLING.store(false, Ordering::SeqCst);
    }
}

/// Download ffmpeg and ffprobe into the app's bin folder.
///
/// Returns the paths that were found or written. A checksum mismatch aborts
/// the install and leaves the previous files untouched.
pub async fn install(app: &AppHandle, force: bool) -> Result<Vec<PathBuf>, String> {
    let dir = bin_dir().ok_or_else(|| "Could not find the app data folder.".to_string())?;
    install_into(Some(app), &dir, force).await
}

async fn install_into(
    app: Option<&AppHandle>,
    dir: &Path,
    force: bool,
) -> Result<Vec<PathBuf>, String> {
    let _guard = InstallGuard::acquire()?;
    let assets = assets_for(std::env::consts::OS, std::env::consts::ARCH).ok_or_else(|| {
        format!(
            "One-click setup is not available for {} {}. Install ffmpeg and ffprobe yourself and put them on your PATH.",
            std::env::consts::OS,
            std::env::consts::ARCH
        )
    })?;
    std::fs::create_dir_all(dir)
        .map_err(|err| format!("Could not create {}: {err}", dir.display()))?;

    let paths: Vec<PathBuf> = assets
        .iter()
        .map(|asset| dir.join(format!("{}{}", asset.file, std::env::consts::EXE_SUFFIX)))
        .collect();

    if !force && paths.iter().all(|path| path.is_file()) {
        return Ok(paths);
    }

    ensure_crypto_provider();
    let client = reqwest::Client::builder()
        .user_agent(concat!("MediaDownloader/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|err| format!("Could not start the download: {err}"))?;

    for (asset, destination) in assets.iter().zip(paths.iter()) {
        if !force && destination.is_file() {
            continue;
        }
        download(&client, app, asset, destination).await?;
    }

    Ok(paths)
}

fn ensure_crypto_provider() {
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
}

async fn download(
    client: &reqwest::Client,
    app: Option<&AppHandle>,
    asset: &Asset,
    destination: &Path,
) -> Result<(), String> {
    let url = format!("{RELEASE}/{}", asset.name);
    let mut response = client
        .get(&url)
        .send()
        .await
        .map_err(|err| format!("Could not download {}: {err}", asset.file))?;
    if !response.status().is_success() {
        return Err(format!(
            "Downloading {} failed with HTTP {}.",
            asset.file,
            response.status()
        ));
    }

    let total = response.content_length();
    let part = destination.with_extension("part");
    let mut file = tokio::fs::File::create(&part)
        .await
        .map_err(|err| format!("Could not write {}: {err}", part.display()))?;

    let mut hasher = Sha256::new();
    let mut downloaded = 0u64;
    let mut reported = 0u64;
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|err| format!("Downloading {} failed: {err}", asset.file))?
    {
        if let Err(err) = file.write_all(&chunk).await {
            let _ = std::fs::remove_file(&part);
            return Err(format!("Could not write {}: {err}", part.display()));
        }
        hasher.update(&chunk);
        downloaded += chunk.len() as u64;
        if downloaded - reported >= 512 * 1024 {
            reported = downloaded;
            emit_progress(app, asset, downloaded, total);
        }
    }

    file.flush()
        .await
        .map_err(|err| format!("Could not write {}: {err}", part.display()))?;
    drop(file);

    let actual = hex(&hasher.finalize());
    if actual != asset.sha256 {
        let _ = std::fs::remove_file(&part);
        return Err(format!(
            "{} failed its integrity check and was not installed. Try again.",
            asset.file
        ));
    }

    tokio::fs::rename(&part, destination).await.map_err(|err| {
        let _ = std::fs::remove_file(&part);
        format!(
            "Could not replace {}: {err}. Close running downloads and try again.",
            destination.display()
        )
    })?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(destination, std::fs::Permissions::from_mode(0o755));
    }

    emit_progress(app, asset, downloaded, total);
    Ok(())
}

fn emit_progress(app: Option<&AppHandle>, asset: &Asset, downloaded: u64, total: Option<u64>) {
    let Some(app) = app else {
        return;
    };
    let _ = app.emit(
        "engine:install-progress",
        InstallProgress {
            engine: asset.file.to_string(),
            downloaded,
            total,
        },
    );
}

fn hex(bytes: &[u8]) -> String {
    let mut text = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        use std::fmt::Write as _;
        let _ = write!(text, "{byte:02x}");
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn covers_every_platform_the_app_ships() {
        for (os, arch) in [
            ("windows", "x86_64"),
            ("macos", "aarch64"),
            ("macos", "x86_64"),
            ("linux", "x86_64"),
            ("linux", "aarch64"),
        ] {
            let assets = assets_for(os, arch).expect("platform should be supported");
            assert_eq!(assets[0].file, "ffmpeg");
            assert_eq!(assets[1].file, "ffprobe");
            assert_eq!(assets[0].sha256.len(), 64);
            assert_eq!(assets[1].sha256.len(), 64);
        }
    }

    #[test]
    fn refuses_unknown_platforms() {
        assert!(assets_for("windows", "aarch64").is_none());
        assert!(assets_for("freebsd", "x86_64").is_none());
    }

    #[test]
    fn hex_is_lowercase_and_padded() {
        assert_eq!(hex(&[0, 1, 15, 16, 255]), "00010f10ff");
    }

    #[tokio::test]
    #[ignore = "downloads ffmpeg and ffprobe from GitHub"]
    async fn downloads_and_verifies_the_pinned_builds() {
        let dir = temp_dir();
        let paths = install_into(None, &dir, true)
            .await
            .expect("download the engines");

        assert_eq!(paths.len(), 2);
        for (path, flag) in paths.iter().zip(["-version", "-version"]) {
            assert!(path.is_file());
            let output = std::process::Command::new(path)
                .arg(flag)
                .output()
                .expect("run the downloaded binary");
            assert!(output.status.success());
            assert!(String::from_utf8_lossy(&output.stdout).contains("6.1.1"));
        }

        fs::remove_dir_all(dir).ok();
    }

    fn temp_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("md-installer-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }
}
