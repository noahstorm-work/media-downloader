use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager};

/// Directory where bundled/downloaded engine binaries live (per-user).
pub fn bin_dir() -> Option<PathBuf> {
    dirs::data_dir().map(|d| d.join("media-downloader").join("bin"))
}

/// Directory of binaries shipped inside the app bundle (read-only).
pub fn resource_bin_dir(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .resource_dir()
        .ok()
        .map(|d| d.join("bin"))
        .filter(|d| d.exists())
}

/// Directory of the running executable.
///
/// Tauri copies `externalBin` sidecars here (stripping the target-triple
/// suffix) in both `tauri dev` and bundled builds.
pub fn exe_dir() -> Option<PathBuf> {
    std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(Path::to_path_buf))
}

/// Well-known install locations that a GUI app may not inherit in PATH.
///
/// macOS starts apps from Finder with a minimal PATH, so Homebrew's
/// /opt/homebrew/bin is invisible even after "brew install ffmpeg" worked in
/// the terminal. The same applies to winget, scoop and user-local installs on
/// the other platforms.
pub fn fallback_bin_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();

    if cfg!(target_os = "macos") {
        dirs.extend(
            ["/opt/homebrew/bin", "/usr/local/bin", "/opt/local/bin"]
                .into_iter()
                .map(PathBuf::from),
        );
    } else if cfg!(target_os = "linux") {
        dirs.extend(
            [
                "/usr/local/bin",
                "/snap/bin",
                "/var/lib/flatpak/exports/bin",
            ]
            .into_iter()
            .map(PathBuf::from),
        );
    } else if cfg!(target_os = "windows") {
        if let Some(local) = dirs::data_local_dir() {
            dirs.push(local.join("Microsoft").join("WinGet").join("Links"));
        }
        if let Some(home) = dirs::home_dir() {
            dirs.push(home.join("scoop").join("shims"));
        }
        dirs.push(PathBuf::from(r"C:\ProgramData\chocolatey\bin"));
    }

    if let Some(home) = dirs::home_dir() {
        dirs.push(home.join(".local").join("bin"));
        dirs.push(home.join("bin"));
    }

    dirs
}

/// PATH entries first, then the well-known install locations.
pub fn search_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|paths| std::env::split_paths(&paths).collect())
        .unwrap_or_default();
    dirs.extend(fallback_bin_dirs());
    dirs
}

/// The first directory that contains the binary.
fn find_in(dirs: &[PathBuf], exe: &str) -> Option<PathBuf> {
    dirs.iter()
        .map(|dir| dir.join(exe))
        .find(|candidate| candidate.is_file())
}

/// Resolve an external binary by name, preferring bundled copies over PATH.
pub fn find_binary(app: &AppHandle, name: &str) -> Option<PathBuf> {
    let exe = format!("{}{}", name, std::env::consts::EXE_SUFFIX);

    let bundled = [
        bin_dir().map(|d| d.join(&exe)),
        resource_bin_dir(app).map(|d| d.join(&exe)),
        exe_dir().map(|d| d.join(&exe)),
    ];
    for candidate in bundled.into_iter().flatten() {
        if candidate.is_file() {
            return Some(candidate);
        }
    }

    find_in(&search_dirs(), &exe)
}

/// Copy a bundled engine into the writable per-user folder.
///
/// yt-dlp updates itself in place with `-U`, which fails inside a read-only
/// app bundle. Seed the per-user copy on first launch; later launches reuse
/// whatever version the updater left there.
pub fn ensure_managed_binary(app: &AppHandle, name: &str) -> std::io::Result<Option<PathBuf>> {
    let Some(dir) = bin_dir() else {
        return Ok(None);
    };
    let exe = format!("{}{}", name, std::env::consts::EXE_SUFFIX);
    let destination = dir.join(&exe);
    if destination.is_file() {
        return Ok(Some(destination));
    }

    let bundled = [
        resource_bin_dir(app).map(|d| d.join(&exe)),
        exe_dir().map(|d| d.join(&exe)),
    ];
    let Some(source) = bundled.into_iter().flatten().find(|path| path.is_file()) else {
        return Ok(None);
    };

    copy_if_missing(&source, &destination)?;
    Ok(Some(destination))
}

fn copy_if_missing(source: &Path, destination: &Path) -> std::io::Result<bool> {
    if destination.is_file() {
        return Ok(false);
    }
    if let Some(parent) = destination.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::copy(source, destination)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(destination, std::fs::Permissions::from_mode(0o755))?;
    }
    Ok(true)
}

/// Prefer Deno for yt-dlp's signature solving, but fall back to Node.js.
///
/// The app ships a Deno sidecar, so this normally resolves without the user
/// installing anything.
pub fn find_js_runtime(app: &AppHandle) -> Option<(String, PathBuf)> {
    find_binary(app, "deno")
        .map(|path| ("deno".to_string(), path))
        .or_else(|| find_binary(app, "node").map(|path| ("node".to_string(), path)))
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineStatus {
    pub yt_dlp: Option<String>,
    pub ffmpeg: Option<String>,
    pub js_runtime: Option<String>,
    pub js_runtime_name: Option<String>,
    pub yt_dlp_version: Option<String>,
    pub ffmpeg_version: Option<String>,
    pub js_runtime_version: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn temp_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("md-sidecar-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn finds_a_binary_in_a_later_directory() {
        let dir = temp_dir();
        let exe = format!("yt-dlp{}", std::env::consts::EXE_SUFFIX);
        let file = dir.join(&exe);
        fs::write(&file, b"binary").expect("write binary");

        let found = find_in(&[dir.join("missing"), dir.clone()], &exe);
        assert_eq!(found, Some(file));

        fs::remove_dir_all(dir).expect("remove temp dir");
    }

    #[test]
    fn does_not_invent_a_missing_binary() {
        let dir = temp_dir();
        let exe = format!("ffmpeg{}", std::env::consts::EXE_SUFFIX);
        assert_eq!(find_in(std::slice::from_ref(&dir), &exe), None);
        fs::remove_dir_all(dir).expect("remove temp dir");
    }

    #[test]
    fn fallback_dirs_cover_user_and_package_manager_installs() {
        let dirs = fallback_bin_dirs();
        if let Some(home) = dirs::home_dir() {
            assert!(dirs.contains(&home.join(".local").join("bin")));
        }

        #[cfg(target_os = "macos")]
        assert!(dirs.contains(&PathBuf::from("/opt/homebrew/bin")));
        #[cfg(target_os = "windows")]
        if let Some(local) = dirs::data_local_dir() {
            assert!(dirs.contains(&local.join("Microsoft").join("WinGet").join("Links")));
        }
        #[cfg(target_os = "linux")]
        assert!(dirs.contains(&PathBuf::from("/snap/bin")));
    }
    #[test]
    fn copies_a_missing_binary_only_once() {
        let dir = temp_dir();
        let source = dir.join("source");
        let destination = dir.join("nested").join("destination");
        fs::write(&source, b"engine").unwrap();

        assert!(copy_if_missing(&source, &destination).unwrap());
        assert_eq!(fs::read(&destination).unwrap(), b"engine");
        assert!(!copy_if_missing(&source, &destination).unwrap());

        fs::remove_dir_all(dir).ok();
    }
}
