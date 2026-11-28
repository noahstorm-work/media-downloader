//! Helpers for launching console programs from a GUI process.

use tokio::process::Command;

/// Windows creates a console window for every console child process, so a
/// black terminal would flash in front of the app for every download (and for
/// the ffmpeg processes yt-dlp starts). `CREATE_NO_WINDOW` gives the child a
/// console that is never shown, while keeping its piped stdio working.
#[cfg(windows)]
pub fn hide_console(cmd: &mut Command) {
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(windows))]
pub fn hide_console(_cmd: &mut Command) {}
