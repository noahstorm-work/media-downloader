fn main() {
    tauri_build::build();

    // Windows test harnesses do not receive the app manifest that tauri-build
    // embeds in the binaries. Without comctl32 v6 the loader cannot resolve
    // TaskDialogIndirect (pulled in by the dialog plugin) and the test process
    // dies before the first test runs. scripts/test-rust.mjs sets this flag
    // and only builds the lib test, so normal binaries are never affected.
    println!("cargo:rerun-if-env-changed=MD_TEST_MANIFEST");

    #[cfg(windows)]
    if std::env::var_os("MD_TEST_MANIFEST").is_some() {
        let manifest = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("test.manifest");
        println!("cargo:rerun-if-changed={}", manifest.display());
        println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
        println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());
    }
}
