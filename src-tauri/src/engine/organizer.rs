use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// Replace characters that are invalid in file names on Windows/macOS/Linux.
pub fn sanitize_component(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => out.push('_'),
            c if (c as u32) < 0x20 => out.push('_'),
            c => out.push(c),
        }
    }
    let trimmed = out.trim().trim_end_matches('.');
    if trimmed.is_empty() {
        "unknown".to_string()
    } else {
        trimmed.to_string()
    }
}

/// Render a pattern such as `{uploader}/{playlist}/{index} - {title}`.
pub fn render_pattern(pattern: &str, vars: &HashMap<String, String>) -> String {
    let mut out = pattern.to_string();
    for (key, value) in vars {
        out = out.replace(&format!("{{{}}}", key), value);
    }
    out
}

/// Build a full output path (without extension) from a pattern and variables.
pub fn build_output_path(
    base_dir: &Path,
    pattern: &str,
    vars: &HashMap<String, String>,
) -> PathBuf {
    let rendered = render_pattern(pattern, vars);
    let mut path = base_dir.to_path_buf();
    for part in rendered.split(['/', '\\']) {
        if part.is_empty() || part == "." || part == ".." {
            continue;
        }
        path.push(sanitize_component(part));
    }
    path
}

/// Append an extension without clobbering dots in the file name.
pub fn with_extension(path: &Path, ext: &str) -> PathBuf {
    let mut os = path.to_path_buf().into_os_string();
    if !ext.is_empty() {
        os.push(".");
        os.push(ext);
    }
    PathBuf::from(os)
}

/// Zero-pad a playlist index based on the largest index in the playlist.
///
/// At least two digits are used so short playlists still read as "01", "02";
/// longer ones grow to fit (100 -> "001", "100"). Using the largest index keeps
/// subsets aligned: selecting items 5 and 100 sorts as "005" and "100".
pub fn format_index(index: i64, max_index: i64) -> String {
    let width = max_index.max(1).to_string().len().max(2);
    format!("{:0width$}", index.max(0), width = width)
}

/// If a file already exists, append " (1)", " (2)", ... before the extension.
pub fn unique_path(path: &Path) -> PathBuf {
    if !path.exists() {
        return path.to_path_buf();
    }
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    let ext = path
        .extension()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    let parent = path.parent().unwrap_or_else(|| Path::new(""));
    for i in 1..1000 {
        let name = if ext.is_empty() {
            format!("{} ({})", stem, i)
        } else {
            format!("{} ({}).{}", stem, i, ext)
        };
        let candidate = parent.join(name);
        if !candidate.exists() {
            return candidate;
        }
    }
    path.to_path_buf()
}

/// Write an M3U8 playlist pointing at the downloaded files, in order.
/// The playlist is named after the playlist so two playlists in the same
/// folder do not overwrite each other.
pub fn write_m3u8(dir: &Path, files: &[PathBuf], name: &str) -> std::io::Result<PathBuf> {
    let stem = sanitize_component(if name.trim().is_empty() {
        "playlist"
    } else {
        name.trim()
    });
    let m3u = dir.join(format!("{}.m3u8", stem));
    let mut content = String::from("#EXTM3U\n");
    for file in files {
        if let Some(name) = file.file_name() {
            let name = name.to_string_lossy();
            content.push_str("#EXTINF:-1,");
            content.push_str(&name);
            content.push('\n');
            content.push_str(&name);
            content.push('\n');
        }
    }
    std::fs::write(&m3u, content)?;
    Ok(m3u)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_invalid_characters() {
        assert_eq!(sanitize_component("a/b:c"), "a_b_c");
        assert_eq!(sanitize_component("  "), "unknown");
    }

    #[test]
    fn zero_pads_index() {
        assert_eq!(format_index(1, 2), "01");
        assert_eq!(format_index(3, 120), "003");
        assert_eq!(format_index(3, 5), "03");
        assert_eq!(format_index(5, 100), "005");
    }

    #[test]
    fn renders_pattern() {
        let mut vars = HashMap::new();
        vars.insert("title".to_string(), "Hello".to_string());
        assert_eq!(
            render_pattern("{index} - {title}", &vars),
            "{index} - Hello"
        );
    }
}
