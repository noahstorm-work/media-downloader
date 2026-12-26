import { useId, type ChangeEvent } from "react";
import { useTranslation } from "react-i18next";
import {
  AUDIO_BITRATES,
  AUDIO_CHANNELS,
  AUDIO_FORMATS,
  AUDIO_SAMPLE_RATES,
  SPONSORBLOCK_CATEGORIES,
  SUBTITLE_FORMATS,
  VIDEO_CODECS,
  VIDEO_CONTAINERS,
  VIDEO_FRAME_RATES,
} from "@/lib/formatPreference";
import {
  MediaKind,
  hasVideoFormats,
  type FormatSelection,
  type MediaInfo,
} from "@/lib/types";
import { cn } from "@/lib/utils";

const VIDEO_QUALITIES = [
  "best",
  "4320",
  "2160",
  "1440",
  "1080",
  "720",
  "480",
  "360",
  "240",
  "144",
];
const LOSSLESS_AUDIO_FORMATS = new Set(["flac", "wav", "alac"]);
const EMBEDDED_SUBTITLE_CONTAINERS = new Set(["mp4", "mkv", "mov"]);

const CATEGORY_LABELS: Record<string, string> = {
  sponsor: "format.categories.sponsor",
  selfpromo: "format.categories.selfpromo",
  interaction: "format.categories.interaction",
  intro: "format.categories.intro",
  outro: "format.categories.outro",
  preview: "format.categories.preview",
  music_offtopic: "format.categories.musicOfftopic",
  filler: "format.categories.filler",
};

interface FormatPickerProps {
  value: FormatSelection;
  onChange: (value: FormatSelection) => void;
  media?: MediaInfo;
}

function Select({
  label,
  value,
  options,
  onChange,
  formatOption,
  disabled,
  describedBy,
}: {
  label: string;
  value: string;
  options: readonly string[];
  onChange: (value: string) => void;
  formatOption?: (option: string) => string;
  disabled?: boolean;
  describedBy?: string;
}) {
  return (
    <label className="text-muted-foreground flex flex-col gap-1 text-xs font-medium">
      {label}
      <select
        value={value}
        disabled={disabled}
        aria-describedby={describedBy}
        onChange={(event) => onChange(event.target.value)}
        className="border-input bg-background text-foreground focus-visible:ring-ring h-11 rounded-md border px-2 text-sm shadow-sm outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {options.map((option) => (
          <option key={option} value={option}>
            {formatOption ? formatOption(option) : option}
          </option>
        ))}
      </select>
    </label>
  );
}

function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event: ChangeEvent<HTMLInputElement>) =>
          onChange(event.target.checked)
        }
        className="border-input focus-visible:ring-ring size-4 rounded focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none"
      />
      {label}
    </label>
  );
}

export function FormatPicker({ value, onChange, media }: FormatPickerProps) {
  const { t } = useTranslation();
  const id = useId();
  const audioOnlySourceId = `${id}-audio-only-source`;
  const codecHintId = `${id}-codec-hint`;
  const bitrateHintId = `${id}-bitrate-hint`;
  const set = <K extends keyof FormatSelection>(
    key: K,
    next: FormatSelection[K],
  ) => onChange({ ...value, [key]: next });

  const availableHeights = Array.from(
    new Set(
      (media?.formats ?? [])
        .map((format) => format.height)
        .filter((height): height is number => Boolean(height)),
    ),
  ).sort((a, b) => b - a);
  const qualityOptions = availableHeights.length
    ? ["best", ...availableHeights.map((height) => String(height))]
    : VIDEO_QUALITIES;

  // Audio-only sources (SoundCloud tracks, podcast feeds) have no video
  // stream to request. Show the audio controls and hide the video tab so the
  // queue cannot ask for a stream that does not exist.
  const hasVideo = hasVideoFormats(media);
  const kind = hasVideo ? value.kind : "audio";
  const audioFormat = value.audioFormat ?? "mp3";
  const originalAudio = audioFormat === "best";
  const lossless = LOSSLESS_AUDIO_FORMATS.has(audioFormat);
  const bitrateIgnored = originalAudio || lossless;
  const container = value.container ?? "mp4";
  const canEmbedSubtitles =
    kind === "video" && EMBEDDED_SUBTITLE_CONTAINERS.has(container);
  const categories = value.sponsorblockCategories ?? ["sponsor"];

  const toggleCategory = (category: string) => {
    const next = categories.includes(category)
      ? categories.filter((item) => item !== category)
      : [...categories, category];
    set("sponsorblockCategories", next);
  };

  return (
    <div className="border-border bg-card flex flex-col gap-4 rounded-lg border p-4">
      <div
        role="group"
        aria-label={t("format.kindLabel")}
        aria-describedby={hasVideo ? undefined : audioOnlySourceId}
        className="bg-muted inline-flex w-full rounded-md p-1"
      >
        {(["video", "audio"] as MediaKind[]).map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => set("kind", option)}
            aria-pressed={kind === option}
            disabled={option === "video" && !hasVideo}
            className={cn(
              "focus-visible:ring-ring flex min-h-11 flex-1 items-center justify-center rounded-sm px-3 py-2 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40",
              kind === option
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {option === "video" ? t("format.video") : t("format.audioOnly")}
          </button>
        ))}
      </div>

      {!hasVideo && (
        <p
          id={audioOnlySourceId}
          className="text-muted-foreground -mt-1 text-xs"
        >
          {t("format.audioOnlySource")}
        </p>
      )}

      {kind === "video" ? (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Select
              label={t("format.quality")}
              value={value.quality}
              options={qualityOptions}
              onChange={(quality) => set("quality", quality)}
              formatOption={(quality) =>
                quality === "best"
                  ? t(
                      ["mp4", "mov", "avi"].includes(container)
                        ? "format.bestCompatible"
                        : "format.bestQuality",
                    )
                  : `${quality}p`
              }
            />
            <Select
              label={t("format.container")}
              value={container}
              options={VIDEO_CONTAINERS}
              onChange={(container) => set("container", container)}
              formatOption={(container) => container.toUpperCase()}
            />
            <Select
              label={t("format.videoCodec")}
              value={value.videoCodec ?? "auto"}
              options={VIDEO_CODECS}
              describedBy={codecHintId}
              onChange={(videoCodec) => set("videoCodec", videoCodec)}
              formatOption={(codec) => {
                switch (codec) {
                  case "h264":
                    return "H.264";
                  case "h265":
                    return "H.265 / HEVC";
                  case "vp9":
                    return "VP9";
                  case "av1":
                    return "AV1";
                  default:
                    return t("format.autoBest");
                }
              }}
            />
            <Select
              label={t("format.frameRate")}
              value={value.videoFps ?? "auto"}
              options={VIDEO_FRAME_RATES}
              onChange={(videoFps) => set("videoFps", videoFps)}
              formatOption={(fps) =>
                fps === "auto" ? t("format.auto") : `${fps} fps`
              }
            />
          </div>
          <p id={codecHintId} className="text-muted-foreground text-xs">
            {t("format.codecHint")}
          </p>
        </>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Select
              label={t("format.format")}
              value={audioFormat}
              options={AUDIO_FORMATS}
              onChange={(audioFormat) => set("audioFormat", audioFormat)}
              formatOption={(format) =>
                format === "best"
                  ? t("format.originalAudio")
                  : format.toUpperCase()
              }
            />
            {bitrateIgnored ? (
              <div className="text-muted-foreground flex flex-col gap-1 text-xs font-medium">
                <span id="audio-bitrate-label">{t("format.bitrate")}</span>
                <output
                  aria-labelledby="audio-bitrate-label"
                  className="border-input bg-muted text-foreground flex h-11 items-center rounded-md border px-2 text-sm"
                >
                  {originalAudio
                    ? t("format.originalBitrate")
                    : t("format.lossless")}
                </output>
              </div>
            ) : (
              <Select
                label={t("format.bitrate")}
                value={value.audioQuality ?? "best"}
                options={AUDIO_BITRATES}
                describedBy={bitrateHintId}
                onChange={(audioQuality) => set("audioQuality", audioQuality)}
                formatOption={(quality) =>
                  quality === "best" ? t("format.bestAudio") : `${quality} kbps`
                }
              />
            )}
            <Select
              label={t("format.sampleRate")}
              value={value.audioSampleRate ?? "auto"}
              options={AUDIO_SAMPLE_RATES}
              onChange={(audioSampleRate) =>
                set("audioSampleRate", audioSampleRate)
              }
              formatOption={(rate) =>
                rate === "auto"
                  ? t("format.auto")
                  : `${Number(rate) / 1000} kHz`
              }
              disabled={originalAudio}
            />
            <Select
              label={t("format.channels")}
              value={value.audioChannels ?? "auto"}
              options={AUDIO_CHANNELS}
              onChange={(audioChannels) => set("audioChannels", audioChannels)}
              formatOption={(channels) => {
                if (channels === "stereo") return t("format.stereo");
                if (channels === "mono") return t("format.mono");
                return t("format.auto");
              }}
              disabled={originalAudio}
            />
          </div>
          {!bitrateIgnored && (
            <p id={bitrateHintId} className="text-muted-foreground text-xs">
              {t("format.bitrateHint")}
            </p>
          )}
        </>
      )}

      <details className="group">
        <summary className="text-muted-foreground hover:text-foreground focus-visible:ring-ring inline-flex min-h-11 cursor-pointer items-center rounded-sm text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none">
          {t("format.advanced")}
        </summary>
        <div className="mt-3 flex flex-col gap-3">
          <Toggle
            label={t("format.embedMetadata")}
            checked={value.embedMetadata}
            onChange={(embedMetadata) => set("embedMetadata", embedMetadata)}
          />
          {kind === "video" && (
            <Toggle
              label={t("format.embedChapters")}
              checked={value.embedChapters ?? true}
              onChange={(embedChapters) => set("embedChapters", embedChapters)}
            />
          )}
          <Toggle
            label={t("format.embedThumbnail")}
            checked={value.embedThumbnail ?? true}
            onChange={(embedThumbnail) => set("embedThumbnail", embedThumbnail)}
          />
          <Toggle
            label={t("format.thumbnail")}
            checked={value.writeThumbnail}
            onChange={(writeThumbnail) => set("writeThumbnail", writeThumbnail)}
          />
          <Toggle
            label={t("format.subtitles")}
            checked={value.writeSubtitles}
            onChange={(writeSubtitles) => set("writeSubtitles", writeSubtitles)}
          />
          {value.writeSubtitles && (
            <>
              <label className="text-muted-foreground flex flex-col gap-1 text-xs font-medium">
                {t("format.subtitleLanguages")}
                <input
                  value={value.subtitleLangs.join(",")}
                  onChange={(event) =>
                    set(
                      "subtitleLangs",
                      event.target.value
                        .split(",")
                        .map((lang) => lang.trim())
                        .filter(Boolean),
                    )
                  }
                  placeholder={t("format.subtitlePlaceholder")}
                  className="border-input bg-background text-foreground focus-visible:ring-ring h-11 rounded-md border px-3 text-sm shadow-sm outline-none focus-visible:ring-2"
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <Select
                  label={t("format.subtitleFormat")}
                  value={value.subtitleFormat ?? "srt"}
                  options={SUBTITLE_FORMATS}
                  onChange={(subtitleFormat) =>
                    set("subtitleFormat", subtitleFormat)
                  }
                  formatOption={(format) => format.toUpperCase()}
                />
              </div>
              {canEmbedSubtitles && (
                <Toggle
                  label={t("format.embedSubtitles")}
                  checked={value.embedSubtitles ?? false}
                  onChange={(embedSubtitles) =>
                    set("embedSubtitles", embedSubtitles)
                  }
                />
              )}
            </>
          )}
          <Toggle
            label={t("format.sponsorblock")}
            checked={value.sponsorblock}
            onChange={(sponsorblock) => set("sponsorblock", sponsorblock)}
          />
          {value.sponsorblock && (
            <fieldset className="flex flex-col gap-2">
              <legend className="text-muted-foreground mb-1 text-xs font-medium">
                {t("format.sponsorblockCategories")}
              </legend>
              <div className="grid grid-cols-2 gap-2">
                {SPONSORBLOCK_CATEGORIES.map((category) => (
                  <Toggle
                    key={category}
                    label={t(CATEGORY_LABELS[category])}
                    checked={categories.includes(category)}
                    onChange={() => toggleCategory(category)}
                  />
                ))}
              </div>
            </fieldset>
          )}
          <div className="grid grid-cols-2 gap-3">
            <label className="text-muted-foreground flex flex-col gap-1 text-xs font-medium">
              {t("format.clipStart")}
              <input
                value={value.clipStart ?? ""}
                onChange={(event) =>
                  set("clipStart", event.target.value || undefined)
                }
                placeholder="00:01:30"
                className="border-input bg-background text-foreground focus-visible:ring-ring h-11 rounded-md border px-3 text-sm shadow-sm outline-none focus-visible:ring-2"
              />
            </label>
            <label className="text-muted-foreground flex flex-col gap-1 text-xs font-medium">
              {t("format.clipEnd")}
              <input
                value={value.clipEnd ?? ""}
                onChange={(event) =>
                  set("clipEnd", event.target.value || undefined)
                }
                placeholder="00:02:00"
                className="border-input bg-background text-foreground focus-visible:ring-ring h-11 rounded-md border px-3 text-sm shadow-sm outline-none focus-visible:ring-2"
              />
            </label>
          </div>
          <label className="text-muted-foreground flex flex-col gap-1 text-xs font-medium">
            {t("format.customFormat")}
            <input
              value={value.customFormat ?? ""}
              onChange={(event) => set("customFormat", event.target.value)}
              placeholder={t("format.customPlaceholder")}
              className="border-input bg-background text-foreground focus-visible:ring-ring h-11 rounded-md border px-3 text-sm shadow-sm outline-none focus-visible:ring-2"
            />
          </label>
        </div>
      </details>
    </div>
  );
}
