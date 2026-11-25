import type { ChangeEvent } from "react";
import { useTranslation } from "react-i18next";
import { MediaKind, type FormatSelection, type MediaInfo } from "@/lib/types";
import { cn } from "@/lib/utils";

const VIDEO_QUALITIES = ["best", "2160", "1440", "1080", "720", "480", "360"];
const VIDEO_CONTAINERS = ["mp4", "mkv", "webm"];
const AUDIO_FORMATS = ["mp3", "m4a", "aac", "opus", "flac", "wav"];
const AUDIO_QUALITIES = ["best", "320", "256", "192", "128"];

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
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
  formatOption?: (option: string) => string;
}) {
  return (
    <label className="text-muted-foreground flex flex-col gap-1 text-xs font-medium">
      {label}
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="border-input bg-background text-foreground focus-visible:ring-ring h-9 rounded-md border px-2 text-sm shadow-sm outline-none focus-visible:ring-1"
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
    <label className="flex cursor-pointer items-center gap-2 text-sm">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event: ChangeEvent<HTMLInputElement>) =>
          onChange(event.target.checked)
        }
        className="border-input size-4 rounded"
      />
      {label}
    </label>
  );
}

export function FormatPicker({ value, onChange, media }: FormatPickerProps) {
  const { t } = useTranslation();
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

  const audioBitrates = (media?.formats ?? [])
    .map((format) => format.abr)
    .filter((abr): abr is number => Boolean(abr));
  const audioQualityOptions = Array.from(
    new Set(["best", ...audioBitrates.map((abr) => String(Math.round(abr)))]),
  );

  return (
    <div className="border-border bg-card flex flex-col gap-4 rounded-lg border p-4">
      <div className="bg-muted inline-flex w-full rounded-md p-1">
        {(["video", "audio"] as MediaKind[]).map((kind) => (
          <button
            key={kind}
            type="button"
            onClick={() => set("kind", kind)}
            className={cn(
              "flex-1 rounded-sm px-3 py-1.5 text-sm font-medium transition-colors",
              value.kind === kind
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {kind === "video" ? t("format.video") : t("format.audioOnly")}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {value.kind === "video" ? (
          <>
            <Select
              label={t("format.quality")}
              value={value.quality}
              options={qualityOptions}
              onChange={(quality) => set("quality", quality)}
              formatOption={(quality) =>
                quality === "best"
                  ? t(
                      value.container === "mp4"
                        ? "format.bestCompatible"
                        : "format.bestQuality",
                    )
                  : `${quality}p`
              }
            />
            <Select
              label={t("format.container")}
              value={value.container ?? "mp4"}
              options={VIDEO_CONTAINERS}
              onChange={(container) => set("container", container)}
              formatOption={(container) => container.toUpperCase()}
            />
          </>
        ) : (
          <>
            <Select
              label={t("format.format")}
              value={value.audioFormat ?? "mp3"}
              options={AUDIO_FORMATS}
              onChange={(audioFormat) => set("audioFormat", audioFormat)}
              formatOption={(audioFormat) => audioFormat.toUpperCase()}
            />
            <Select
              label={t("format.quality")}
              value={value.audioQuality ?? "best"}
              options={
                audioQualityOptions.length
                  ? audioQualityOptions
                  : AUDIO_QUALITIES
              }
              onChange={(audioQuality) => set("audioQuality", audioQuality)}
              formatOption={(quality) =>
                quality === "best" ? t("format.bestQuality") : `${quality} kbps`
              }
            />
          </>
        )}
      </div>

      {value.kind === "video" && (
        <p className="text-muted-foreground text-xs">{t("format.codecHint")}</p>
      )}

      <details className="group">
        <summary className="text-muted-foreground hover:text-foreground cursor-pointer text-sm font-medium transition-colors">
          {t("format.advanced")}
        </summary>
        <div className="mt-3 flex flex-col gap-3">
          <Toggle
            label={t("format.embedMetadata")}
            checked={value.embedMetadata}
            onChange={(embedMetadata) => set("embedMetadata", embedMetadata)}
          />
          <Toggle
            label={t("format.subtitles")}
            checked={value.writeSubtitles}
            onChange={(writeSubtitles) => set("writeSubtitles", writeSubtitles)}
          />
          {value.writeSubtitles && (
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
              className="border-input bg-background text-foreground focus-visible:ring-ring h-9 rounded-md border px-3 text-sm shadow-sm outline-none focus-visible:ring-1"
            />
          )}
          <Toggle
            label={t("format.thumbnail")}
            checked={value.writeThumbnail}
            onChange={(writeThumbnail) => set("writeThumbnail", writeThumbnail)}
          />
          <Toggle
            label={t("format.sponsorblock")}
            checked={value.sponsorblock}
            onChange={(sponsorblock) => set("sponsorblock", sponsorblock)}
          />
          <div className="grid grid-cols-2 gap-3">
            <label className="text-muted-foreground flex flex-col gap-1 text-xs font-medium">
              {t("format.clipStart")}
              <input
                value={value.clipStart ?? ""}
                onChange={(event) =>
                  set("clipStart", event.target.value || undefined)
                }
                placeholder="00:01:30"
                className="border-input bg-background text-foreground focus-visible:ring-ring h-9 rounded-md border px-3 text-sm shadow-sm outline-none focus-visible:ring-1"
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
                className="border-input bg-background text-foreground focus-visible:ring-ring h-9 rounded-md border px-3 text-sm shadow-sm outline-none focus-visible:ring-1"
              />
            </label>
          </div>
          <label className="text-muted-foreground flex flex-col gap-1 text-xs font-medium">
            {t("format.customFormat")}
            <input
              value={value.customFormat ?? ""}
              onChange={(event) => set("customFormat", event.target.value)}
              placeholder={t("format.customPlaceholder")}
              className="border-input bg-background text-foreground focus-visible:ring-ring h-9 rounded-md border px-3 text-sm shadow-sm outline-none focus-visible:ring-1"
            />
          </label>
        </div>
      </details>
    </div>
  );
}
