//! End-to-end smoke tests that hit the real yt-dlp/ffmpeg binaries and the
//! network. They are `#[ignore]`d by default so CI stays offline and fast;
//! run them locally with:
//!
//! ```sh
//! cargo test --manifest-path src-tauri/Cargo.toml --test engine_smoke -- --ignored --nocapture
//! ```

use std::path::PathBuf;
use std::time::Duration;

use std::collections::HashMap;
use std::path::Path;

use media_downloader_lib::engine::organizer::{
    build_output_path, format_index, with_extension, write_m3u8,
};
use media_downloader_lib::engine::sidecar::bin_dir;
use media_downloader_lib::engine::ytdlp::YtDlp;
use media_downloader_lib::models::{DownloadEvent, FormatSelection, MediaKind};
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;

/// Locate a JavaScript runtime for yt-dlp. Prefer the bundled Deno sidecar
/// that tauri-build copies next to the test binary, then fall back to `node`
/// on PATH. yt-dlp needs one of them to solve YouTube's signature challenge.
fn find_js_runtime() -> Option<(String, PathBuf)> {
    // tauri-build copies the sidecar next to the main executable. Depending on
    // how cargo places the test harness that is one or more directories above
    // this process, so walk up a few levels.
    if let Ok(exe) = std::env::current_exe() {
        let mut dir = exe.parent().map(Path::to_path_buf);
        for _ in 0..6 {
            let Some(current) = dir else { break };
            let deno = if cfg!(windows) {
                current.join("deno.exe")
            } else {
                current.join("deno")
            };
            if deno.is_file() {
                return Some(("deno".to_string(), deno));
            }
            dir = current.parent().map(Path::to_path_buf);
        }
    }
    find_node().map(|path| ("node".to_string(), path))
}

/// Find `node` on PATH. yt-dlp uses it to solve YouTube's signature
/// challenge; without it most video downloads fail.
fn find_node() -> Option<PathBuf> {
    let paths = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&paths) {
        let candidate = dir.join("node");
        let candidate = if cfg!(windows) {
            candidate.with_extension("exe")
        } else {
            candidate
        };
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn engines() -> Option<(PathBuf, PathBuf, String, PathBuf)> {
    let bin = bin_dir()?;
    let exe = |name: &str| {
        let mut path = bin.join(name);
        path.set_extension("exe");
        path
    };
    let yt_dlp = exe("yt-dlp");
    let ffmpeg = exe("ffmpeg");
    let (js_name, js_path) = find_js_runtime()?;
    if yt_dlp.is_file() && ffmpeg.is_file() {
        println!("using js runtime {} at {}", js_name, js_path.display());
        Some((yt_dlp, ffmpeg, js_name, js_path))
    } else {
        None
    }
}

/// A tiny, stable Creative Commons clip (~10s) used to exercise the real
/// download pipeline: args, progress parsing, output discovery and cleanup.
const SAMPLE_URL: &str = "https://www.youtube.com/watch?v=jNQXAC9IVRw";

#[tokio::test]
#[ignore = "requires network access and local engine binaries"]
async fn downloads_audio_with_progress_events() {
    let Some((yt_dlp, ffmpeg, js_name, js_path)) = engines() else {
        eprintln!("skipping: yt-dlp/ffmpeg/js runtime not found");
        return;
    };

    let dir = std::env::temp_dir().join(format!("md-smoke-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let output = dir.join("smoke.mp3");

    let format = FormatSelection {
        kind: MediaKind::Audio,
        audio_format: Some("mp3".into()),
        embed_metadata: true,
        ..FormatSelection::default()
    };

    let (tx, mut rx) = mpsc::unbounded_channel();
    let ytdlp = YtDlp::new(
        yt_dlp,
        Some(ffmpeg),
        Some((js_name, js_path)),
        None,
        None,
        None,
    );
    let result = ytdlp
        .run(
            "smoke",
            SAMPLE_URL,
            &format,
            &output,
            Some((1, 3)),
            None,
            &tx,
            CancellationToken::new(),
        )
        .await;
    drop(tx);

    let mut saw_progress = false;
    while let Ok(event) = rx.try_recv() {
        if let DownloadEvent::Progress { fraction, .. } = event {
            saw_progress |= fraction > 0.0;
        }
    }

    let path = result.expect("download should succeed");
    let bytes = std::fs::metadata(&path).expect("output exists").len();
    assert!(bytes > 1_000, "output file is suspiciously small: {bytes}");
    assert!(saw_progress, "no progress events were emitted");

    std::fs::remove_dir_all(&dir).ok();
    println!("downloaded {} bytes to {}", bytes, path.display());
}

#[tokio::test]
#[ignore = "requires network access and local engine binaries"]
async fn fetch_metadata_sees_a_single_video_without_expanding_playlists() {
    let Some((yt_dlp, _, js_name, js_path)) = engines() else {
        eprintln!("skipping: yt-dlp not found");
        return;
    };
    let ytdlp = YtDlp::new(yt_dlp, None, Some((js_name, js_path)), None, None, None);
    let result = tokio::time::timeout(Duration::from_secs(60), ytdlp.fetch_metadata(SAMPLE_URL))
        .await
        .expect("metadata lookup timed out")
        .expect("metadata lookup failed");

    match result {
        media_downloader_lib::models::MetadataResult::Video(video) => {
            assert!(!video.title.is_empty());
        }
        other => panic!("expected a single video, got {other:?}"),
    }
}

/// Exercises the playlist path end to end: zero-padded file names, the
/// `track` metadata tag (read back with ffprobe) and the M3U8 ordering.
///
/// A stable single clip is queued twice with playlist indexes 1 and 2, which
/// reproduces exactly what the manager does for a real playlist while keeping
/// the test independent of YouTube playlist churn.
#[tokio::test]
#[ignore = "requires network access and local engine binaries"]
async fn preserves_playlist_order_in_names_tags_and_m3u8() {
    let Some((yt_dlp, ffmpeg, js_name, js_path)) = engines() else {
        eprintln!("skipping: yt-dlp/ffmpeg/js runtime not found");
        return;
    };

    let dir = std::env::temp_dir().join(format!("md-playlist-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();

    let format = FormatSelection {
        kind: MediaKind::Audio,
        audio_format: Some("mp3".into()),
        embed_metadata: true,
        ..FormatSelection::default()
    };

    let ytdlp = YtDlp::new(
        yt_dlp,
        Some(ffmpeg.clone()),
        Some((js_name, js_path)),
        None,
        None,
        None,
    );
    let mut files = Vec::new();

    for index in 1..=2i64 {
        let mut vars = HashMap::new();
        vars.insert("title".to_string(), "Playlist Smoke".to_string());
        vars.insert("uploader".to_string(), "Uploader".to_string());
        vars.insert("playlist".to_string(), "Smoke Playlist".to_string());
        vars.insert("index".to_string(), format_index(index, 2));

        let base = build_output_path(&dir, "{index} - {title}", &vars);
        let output = with_extension(&base, "mp3");

        let (tx, _rx) = mpsc::unbounded_channel();
        let path = ytdlp
            .run(
                "playlist",
                SAMPLE_URL,
                &format,
                &output,
                Some((index, 2)),
                None,
                &tx,
                CancellationToken::new(),
            )
            .await
            .expect("playlist item download should succeed");
        files.push(path);
    }

    // 1. Zero-padded, ordered file names.
    assert_eq!(
        files[0].file_name().unwrap().to_string_lossy(),
        "01 - Playlist Smoke.mp3"
    );
    assert_eq!(
        files[1].file_name().unwrap().to_string_lossy(),
        "02 - Playlist Smoke.mp3"
    );

    // 2. Track metadata written by --parse-metadata and readable by players.
    let ffprobe = bin_dir().unwrap().join("ffprobe.exe");
    for (file, expected) in files.iter().zip(["1/2", "2/2"]) {
        let out = std::process::Command::new(&ffprobe)
            .args([
                "-v",
                "error",
                "-show_entries",
                "format_tags=track",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
            ])
            .arg(file)
            .output()
            .expect("ffprobe should run");
        let tag = String::from_utf8_lossy(&out.stdout).trim().to_string();
        assert_eq!(tag, expected, "track tag for {}", file.display());
    }

    // 3. M3U8 lists the files in playlist order.
    let m3u = write_m3u8(&dir, &files, "Smoke Playlist").expect("m3u8 written");
    let content = std::fs::read_to_string(&m3u).unwrap();
    let listed: Vec<&str> = content
        .lines()
        .filter(|line| !line.starts_with('#') && !line.trim().is_empty())
        .collect();
    assert_eq!(
        listed,
        vec!["01 - Playlist Smoke.mp3", "02 - Playlist Smoke.mp3"]
    );

    std::fs::remove_dir_all(Path::new(&dir)).ok();
    println!("playlist smoke passed: {}", dir.display());
}
