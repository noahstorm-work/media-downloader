import { DEFAULT_FORMAT, type FormatSelection } from "@/lib/types";

export const VIDEO_CONTAINERS = ["mp4", "mkv", "webm", "mov", "avi"] as const;
export const VIDEO_CODECS = ["auto", "h264", "h265", "vp9", "av1"] as const;
export const VIDEO_FRAME_RATES = ["auto", "60", "30", "24"] as const;

export const AUDIO_FORMATS = [
  "best",
  "mp3",
  "m4a",
  "aac",
  "opus",
  "vorbis",
  "flac",
  "wav",
  "alac",
] as const;

// The common bitrates people actually pick. Deriving these from YouTube's
// reported abr values produced odd entries like "49 kbps". Lossless formats
// (FLAC/WAV/ALAC) and "best" (keep the original stream) ignore the value.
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

export const AUDIO_SAMPLE_RATES = [
  "auto",
  "96000",
  "48000",
  "44100",
  "22050",
] as const;

export const AUDIO_CHANNELS = ["auto", "stereo", "mono"] as const;
export const SUBTITLE_FORMATS = ["srt", "vtt", "ass", "lrc"] as const;

export const SPONSORBLOCK_CATEGORIES = [
  "sponsor",
  "selfpromo",
  "interaction",
  "intro",
  "outro",
  "preview",
  "music_offtopic",
  "filler",
] as const;

const STORAGE_KEY = "media-downloader:format";

/** The part of a format choice worth remembering between launches. */
export type StickyFormat = Pick<
  FormatSelection,
  | "kind"
  | "quality"
  | "container"
  | "audioFormat"
  | "audioQuality"
  | "videoCodec"
  | "videoFps"
  | "audioSampleRate"
  | "audioChannels"
>;

function pick(format: FormatSelection): StickyFormat {
  return {
    kind: format.kind,
    quality: format.quality,
    container: format.container,
    audioFormat: format.audioFormat,
    audioQuality: format.audioQuality,
    videoCodec: format.videoCodec,
    videoFps: format.videoFps,
    audioSampleRate: format.audioSampleRate,
    audioChannels: format.audioChannels,
  };
}

function isHeight(value: unknown): value is string {
  if (value === "best") return true;
  if (typeof value !== "string") return false;
  const height = Number(value);
  return Number.isInteger(height) && height >= 144 && height <= 4320;
}

function isOneOf<T extends string>(
  value: unknown,
  options: readonly T[],
): value is T {
  return typeof value === "string" && options.includes(value as T);
}

/**
 * Reads the last used video/audio choices. Advanced options (custom format,
 * clipper, subtitles, SponsorBlock) are deliberately not persisted: they are
 * per-download.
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
      audioQuality: isOneOf(stored.audioQuality, AUDIO_BITRATES)
        ? stored.audioQuality
        : fallback.audioQuality,
      videoCodec: isOneOf(stored.videoCodec, VIDEO_CODECS)
        ? stored.videoCodec
        : fallback.videoCodec,
      videoFps: isOneOf(stored.videoFps, VIDEO_FRAME_RATES)
        ? stored.videoFps
        : fallback.videoFps,
      audioSampleRate: isOneOf(stored.audioSampleRate, AUDIO_SAMPLE_RATES)
        ? stored.audioSampleRate
        : fallback.audioSampleRate,
      audioChannels: isOneOf(stored.audioChannels, AUDIO_CHANNELS)
        ? stored.audioChannels
        : fallback.audioChannels,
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
