@echo off
call "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat"
set "PATH=C:\Users\X550C\.cargo\bin;%PATH%"
cd /d "C:\Users\X550C\Desktop\My Documents\Media Downloader"
node scripts\fetch-deno.mjs || exit /b 1
node scripts\fetch-ytdlp.mjs || exit /b 1
cargo test --manifest-path src-tauri\Cargo.toml --test engine_smoke -- --ignored --nocapture
