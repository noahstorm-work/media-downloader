//! Verifies a published update package and proves tampering is rejected.
//!
//! `cargo test` skips this test because it downloads the published release.
//! Run it after publishing:
//!
//! ```text
//! cargo test --manifest-path src-tauri/Cargo.toml --test update_signature -- --ignored --nocapture
//! ```
//!
//! It checks what the updater checks before it installs: the minisign
//! signature from `latest.json`, verified with the public key compiled into the
//! app. A copy with one flipped byte must fail.

use std::fs;
use std::process::Command;

use base64::Engine as _;
use minisign_verify::{PublicKey, Signature};
use serde_json::Value;

const REPO: &str = "noahstorm-work/media-downloader";

#[cfg(all(target_os = "windows", target_arch = "x86_64"))]
fn platform() -> &'static str {
    "windows-x86_64"
}

#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
fn platform() -> &'static str {
    "darwin-aarch64"
}

#[cfg(all(target_os = "macos", target_arch = "x86_64"))]
fn platform() -> &'static str {
    "darwin-x86_64"
}

#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
fn platform() -> &'static str {
    "linux-x86_64"
}

#[cfg(not(any(
    all(target_os = "windows", target_arch = "x86_64"),
    all(target_os = "macos", target_arch = "aarch64"),
    all(target_os = "macos", target_arch = "x86_64"),
    all(target_os = "linux", target_arch = "x86_64"),
)))]
fn platform() -> &'static str {
    panic!("no published package for this platform")
}

fn curl(url: &str) -> Vec<u8> {
    let output = Command::new("curl")
        .args(["-fsSL", "--retry", "3", url])
        .output()
        .expect("curl should be on PATH");
    assert!(
        output.status.success(),
        "curl {url} failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    output.stdout
}

/// Tauri stores the public key and the signature base64-encoded twice: the
/// config value decodes to the minisign file, which is decoded again.
fn decode_base64_text(value: &str) -> String {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(value.trim())
        .expect("value should be base64");
    String::from_utf8(bytes).expect("minisign text should be UTF-8")
}

#[test]
#[ignore = "downloads the published release"]
fn published_package_rejects_a_flipped_byte() {
    let tag =
        std::env::var("RELEASE_TAG").unwrap_or_else(|_| format!("v{}", env!("CARGO_PKG_VERSION")));
    let manifest_url = format!("https://github.com/{REPO}/releases/download/{tag}/latest.json");
    let manifest: Value = serde_json::from_slice(&curl(&manifest_url)).expect("latest.json");

    let entry = &manifest["platforms"][platform()];
    let url = entry["url"].as_str().expect("platform update URL");
    let signature = entry["signature"].as_str().expect("platform signature");

    let config: Value = serde_json::from_str(
        &fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/tauri.conf.json"))
            .expect("read tauri.conf.json"),
    )
    .expect("parse tauri.conf.json");
    let pubkey = config["plugins"]["updater"]["pubkey"]
        .as_str()
        .expect("updater pubkey");

    let public_key = PublicKey::decode(&decode_base64_text(pubkey)).expect("minisign public key");
    let signature = Signature::decode(&decode_base64_text(signature)).expect("minisign signature");

    let bytes = curl(url);
    public_key
        .verify(&bytes, &signature, true)
        .expect("the published package should match its signature");

    let mut tampered = bytes.clone();
    let middle = tampered.len() / 2;
    tampered[middle] ^= 0x01;
    let rejected = public_key.verify(&tampered, &signature, true);

    assert!(
        rejected.is_err(),
        "a package with one flipped byte was accepted"
    );
    println!(
        "{tag} {}: {} bytes verified, flipped byte rejected ({})",
        platform(),
        bytes.len(),
        rejected.expect_err("checked above")
    );
}
