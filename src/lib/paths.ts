export const DEFAULT_FILENAME_PATTERN =
  "Media Downloader/{kind}/{collection}/{uploader}/{title}";
export const DEFAULT_PLAYLIST_FILENAME_PATTERN =
  "Media Downloader/{kind}/{collection}/{playlist}/{index} - {title}";

const SAMPLE_VARS: Record<string, string> = {
  kind: "Video",
  collection: "Single",
  uploader: "Channel Name",
  title: "Video title",
  playlist: "Playlist name",
  index: "01",
};

/** Render a filename pattern with sample values so Settings can preview it. */
export function previewPath(
  dir: string,
  pattern: string,
  playlist: boolean,
  ext = "mp4",
): string {
  const vars = {
    ...SAMPLE_VARS,
    collection: playlist ? "Playlist" : "Single",
  };
  let rendered = pattern;
  for (const [key, value] of Object.entries(vars)) {
    rendered = rendered.split(`{${key}}`).join(value);
  }

  const parts = rendered.split(/[\\/]+/).filter(Boolean);
  if (ext && parts.length > 0) {
    parts[parts.length - 1] = `${parts[parts.length - 1]}.${ext}`;
  }
  const base = dir.trim().replace(/[\\/]+$/, "") || "Downloads";
  const separator = base.includes("\\") ? "\\" : "/";
  return [base, ...parts].join(separator);
}
