//! End-to-end smoke tests that hit the real yt-dlp/ffmpeg binaries and the
//! network. They are `#[ignore]`d by default so CI stays offline and fast;
//! run them locally with:
//!
//! ```sh
//! cargo test --manifest-path src-tauri/Cargo.toml --test engine_smoke -- --ignored --nocapture
//! ```

use std::path::PathBuf;
use std::time::Duration;

use media_downloader_lib::engine::sidecar::bin_dir;
use media_downloader_lib::engine::ytdlp::YtDlp;
use media_downloader_lib::models::{DownloadEvent, FormatSelection, MediaKind};
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;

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

fn engines() -> Option<(PathBuf, PathBuf, PathBuf)> {
    let bin = bin_dir()?;
    let exe = |name: &str| {
        let mut path = bin.join(name);
        path.set_extension("exe");
        path
    };
    let yt_dlp = exe("yt-dlp");
    let ffmpeg = exe("ffmpeg");
    let node = find_node()?;
    if yt_dlp.is_file() && ffmpeg.is_file() {
        Some((yt_dlp, ffmpeg, node))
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
    let Some((yt_dlp, ffmpeg, node)) = engines() else {
        eprintln!("skipping: yt-dlp/ffmpeg not found in {}", bin_dir().unwrap().display());
        return;
    };

    let dir = std::env::temp_dir().join(format!("md-smoke-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let output = dir.join("smoke.mp3");

    let mut format = FormatSelection::default();
    format.kind = MediaKind::Audio;
    format.audio_format = Some("mp3".into());
    format.embed_metadata = true;

    let (tx, mut rx) = mpsc::unbounded_channel();
    let ytdlp = YtDlp::new(yt_dlp, Some(ffmpeg), Some(("node".into(), node)), None);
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
    let Some((yt_dlp, _, node)) = engines() else {
        eprintln!("skipping: yt-dlp not found");
        return;
    };
    let ytdlp = YtDlp::new(yt_dlp, None, Some(("node".into(), node)), None);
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
