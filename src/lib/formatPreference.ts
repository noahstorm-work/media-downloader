import { DEFAULT_FORMAT, type FormatSelection } from "@/lib/types";

export const VIDEO_CONTAINERS = ["mp4", "mkv", "webm"] as const;

export const AUDIO_FORMATS = [
  "mp3",
  "m4a",
  "aac",
  "opus",
  "flac",
  "wav",
] as const;

// The common bitrates people actually pick. Deriving these from YouTube's
// reported abr values produced odd entries like "49 kbps". Lossless formats
// (FLAC/WAV) ignore the value.
export const AUDIO_BITRATES = [
  "best",
  "320",
  "256",
  "192",
  "160",
  "128",
  "96",
  "64",
  "48",
] as const;

const STORAGE_KEY = "media-downloader:format";

/** The part of a format choice worth remembering between launches. */
export type StickyFormat = Pick<
  FormatSelection,
  "kind" | "quality" | "container" | "audioFormat" | "audioQuality"
>;

function pick(format: FormatSelection): StickyFormat {
  return {
    kind: format.kind,
    quality: format.quality,
    container: format.container,
    audioFormat: format.audioFormat,
    audioQuality: format.audioQuality,
  };
}

function isHeight(value: unknown): value is string {
  if (value === "best") return true;
  if (typeof value !== "string") return false;
  const height = Number(value);
  return Number.isInteger(height) && height >= 144 && height <= 4320;
}

function isBitrate(value: unknown): value is string {
  return (
    typeof value === "string" &&
    AUDIO_BITRATES.includes(value as (typeof AUDIO_BITRATES)[number])
  );
}

function isOneOf<T extends string>(
  value: unknown,
  options: readonly T[],
): value is T {
  return typeof value === "string" && options.includes(value as T);
}

/**
 * Reads the last used video/audio choices. Advanced options (custom format,
 * clipper, subtitles) are deliberately not persisted: they are per-download.
 */
export function loadFormatPreference(): StickyFormat {
  const fallback = pick(DEFAULT_FORMAT);
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const stored = JSON.parse(raw) as Record<string, unknown>;
    return {
      kind:
        stored.kind === "video" || stored.kind === "audio"
          ? stored.kind
          : fallback.kind,
      quality: isHeight(stored.quality) ? stored.quality : fallback.quality,
      container: isOneOf(stored.container, VIDEO_CONTAINERS)
        ? stored.container
        : fallback.container,
      audioFormat: isOneOf(stored.audioFormat, AUDIO_FORMATS)
        ? stored.audioFormat
        : fallback.audioFormat,
      audioQuality: isBitrate(stored.audioQuality)
        ? stored.audioQuality
        : fallback.audioQuality,
    };
  } catch {
    // Private mode or a corrupted entry: fall back to the defaults.
    return fallback;
  }
}

export function saveFormatPreference(format: FormatSelection): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(pick(format)));
  } catch {
    // Persisting is a nicety; never break queueing because storage is off.
  }
}
