import { useEffect, useRef, useState, type DragEvent } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { ClipboardPaste, Download, Loader2, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DownloadDoctor } from "@/components/download/DownloadDoctor";
import { FormatPicker } from "@/components/download/FormatPicker";
import { diagnose } from "@/lib/doctor";
import { formatDuration } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  hasVideoFormats,
  type FormatSelection,
  type MediaInfo,
  type MetadataResult,
  type PlaylistInfo,
} from "@/lib/types";
import { useDownloadStore } from "@/stores/downloadStore";
import { useMetadataStore } from "@/stores/metadataStore";

function isVideo(result: MetadataResult): result is { video: MediaInfo } {
  return "video" in result;
}

export function HomePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const url = useMetadataStore((state) => state.url);
  const loading = useMetadataStore((state) => state.loading);
  const result = useMetadataStore((state) => state.result);
  const error = useMetadataStore((state) => state.error);
  const format = useMetadataStore((state) => state.format);
  const selected = useMetadataStore((state) => state.selected);
  const setUrl = useMetadataStore((state) => state.setUrl);
  const setFormat = useMetadataStore((state) => state.setFormat);
  const setSelected = useMetadataStore((state) => state.setSelected);
  const fetchMetadata = useMetadataStore((state) => state.fetch);
  const cancelFetch = useMetadataStore((state) => state.cancel);
  const reset = useMetadataStore((state) => state.reset);
  const queue = useDownloadStore((state) => state.queue);
  const queuePlaylist = useDownloadStore((state) => state.queuePlaylist);
  const [dragging, setDragging] = useState(false);
  const urlInputRef = useRef<HTMLInputElement>(null);
  const diagnosis = error ? diagnose(error) : null;

  const isUrlDrag = (event: DragEvent<HTMLElement>) => {
    const types = Array.from(event.dataTransfer.types);
    return types.includes("text/uri-list") || types.includes("text/plain");
  };

  const dropLink = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setDragging(false);
    // Browsers send "text/uri-list" for dragged links and "text/plain" for
    // dragged text; take the first real line and ignore uri-list comments.
    const raw =
      event.dataTransfer.getData("text/uri-list") ||
      event.dataTransfer.getData("text/plain");
    const link = raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line && !line.startsWith("#"));
    if (!link) return;
    setUrl(link);
    urlInputRef.current?.focus();
  };

  const pasteFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setUrl(text.trim());
        urlInputRef.current?.focus();
      }
    } catch {
      toast.error(t("home.errors.clipboard"));
    }
  };

  // The empty state promises Ctrl+V anywhere. Handle paste at the window
  // level when focus is not in a form field, so the URL lands in the input
  // without relying on clipboard-read permission from a button click.
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      const text = event.clipboardData?.getData("text/plain")?.trim();
      if (!text) return;
      event.preventDefault();
      setUrl(text);
      urlInputRef.current?.focus();
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [setUrl]);

  const downloadVideo = async () => {
    if (!result || !isVideo(result)) return;
    // A track page has no video stream; queue it as audio even if the last
    // remembered choice was a video preset.
    const formatForSource = hasVideoFormats(result.video)
      ? format
      : { ...format, kind: "audio" as const };
    try {
      await queue({
        url: result.video.webpageUrl,
        format: formatForSource,
        title: result.video.title,
        thumbnail: result.video.thumbnail,
        uploader: result.video.uploader,
        duration: result.video.duration,
      });
      toast.success(t("home.toasts.queued"), {
        description: result.video.title,
      });
      reset();
      navigate("/queue");
    } catch (error) {
      toast.error(t("home.errors.queue"), { description: String(error) });
    }
  };

  const downloadPlaylist = async () => {
    if (!result || isVideo(result)) return;
    const playlist = (result as { playlist: PlaylistInfo }).playlist;
    const items = playlist.items.filter((item) => selected.has(item.index));
    if (items.length === 0) {
      toast.error(t("home.errors.noSelection"));
      return;
    }
    try {
      await queuePlaylist({
        playlistId: playlist.id,
        playlistTitle: playlist.title,
        format,
        items: items.map((item) => ({
          url: item.webpageUrl,
          title: item.title,
          thumbnail: item.thumbnail,
          uploader: item.uploader,
          duration: item.duration,
          index: item.index,
        })),
      });
      toast.success(t("home.toasts.queuedCount", { count: items.length }), {
        description: playlist.title,
      });
      reset();
      navigate("/queue");
    } catch (error) {
      toast.error(t("home.errors.queuePlaylist"), {
        description: String(error),
      });
    }
  };

  return (
    <div
      className={cn(
        "mx-auto max-w-4xl space-y-6 p-8 transition-colors",
        dragging && "bg-primary/5",
      )}
      onDragOver={(event) => {
        if (!isUrlDrag(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setDragging(false);
        }
      }}
      onDrop={dropLink}
    >
      <header className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">{t("home.title")}</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            {t("home.subtitle")}
          </p>
        </div>
        {result && (
          <Button variant="ghost" size="sm" onClick={reset}>
            <X /> {t("home.clear")}
          </Button>
        )}
      </header>

      <form
        className="flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void fetchMetadata();
        }}
      >
        <div className="relative min-w-0 flex-1">
          <input
            id="url-input"
            ref={urlInputRef}
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder={t("home.placeholder")}
            spellCheck={false}
            autoFocus
            aria-label={t("home.urlLabel")}
            className={cn(
              "border-input bg-background focus-visible:ring-ring h-10 w-full rounded-md border py-2 pr-9 pl-3 text-sm shadow-sm focus-visible:ring-2 focus-visible:outline-none",
              dragging && "border-primary",
            )}
          />
          {url && (
            <button
              type="button"
              onClick={() => {
                if (loading) void cancelFetch();
                setUrl("");
                urlInputRef.current?.focus();
              }}
              aria-label={t("home.clearUrl")}
              title={t("home.clearUrl")}
              className="text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:ring-ring absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-1.5 transition-colors focus-visible:ring-2 focus-visible:outline-none"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          )}
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={() => void pasteFromClipboard()}
        >
          <ClipboardPaste aria-hidden="true" />
          {t("home.paste")}
        </Button>
        {loading && (
          <Button
            type="button"
            variant="outline"
            onClick={() => void cancelFetch()}
          >
            <X /> {t("home.cancel")}
          </Button>
        )}
        <Button type="submit" disabled={loading}>
          {loading ? (
            <Loader2 className="animate-spin" aria-hidden="true" />
          ) : (
            <Download aria-hidden="true" />
          )}
          {loading ? t("home.fetching") : t("home.fetch")}
        </Button>
      </form>

      {dragging && (
        <div className="border-primary/60 bg-primary/5 text-primary rounded-lg border-2 border-dashed p-4 text-sm font-medium">
          {t("home.dropHint")}
        </div>
      )}

      {loading && (
        <div
          role="status"
          aria-live="polite"
          className="border-border text-muted-foreground flex items-center gap-3 rounded-lg border border-dashed p-6 text-sm"
        >
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          {t("home.fetchingHint")}
        </div>
      )}

      {error &&
        !loading &&
        (diagnosis ? (
          <div className="border-border bg-card space-y-3 rounded-lg border p-4">
            <DownloadDoctor rawLog={error} url={url} />
            <details className="text-muted-foreground text-xs">
              <summary className="w-fit cursor-pointer select-none">
                {t("home.rawLog")}
              </summary>
              <p className="bg-muted mt-1 max-h-32 overflow-y-auto rounded p-2 break-words whitespace-pre-wrap">
                {error}
              </p>
            </details>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void fetchMetadata()}
            >
              <RotateCcw /> {t("home.retry")}
            </Button>
          </div>
        ) : (
          <div
            role="alert"
            className="border-destructive/40 bg-destructive/5 rounded-lg border p-4"
          >
            <p className="text-destructive text-sm font-medium">
              {t("home.fetchErrorTitle")}
            </p>
            <p className="text-muted-foreground mt-1 max-h-32 overflow-y-auto text-xs break-words whitespace-pre-wrap">
              {error}
            </p>
            <Button
              className="mt-3"
              size="sm"
              variant="outline"
              onClick={() => void fetchMetadata()}
            >
              <RotateCcw /> {t("home.retry")}
            </Button>
          </div>
        ))}

      {!result && !loading && !error && (
        <div className="border-border bg-card/50 flex flex-col items-center rounded-xl border border-dashed p-8 text-center">
          <div className="bg-muted text-muted-foreground flex size-12 items-center justify-center rounded-full">
            <Download className="size-5" aria-hidden="true" />
          </div>
          <p className="text-foreground mt-3 text-sm font-medium">
            {t("home.emptyTitle")}
          </p>
          <p className="text-muted-foreground mt-1 max-w-md text-sm leading-relaxed">
            {t("home.emptyBody", { ctrl: t("common.ctrl") })}
          </p>
        </div>
      )}

      {result && isVideo(result) && (
        <div className="space-y-4">
          <div className="border-border bg-card flex gap-4 rounded-lg border p-4">
            {result.video.thumbnail && (
              <img
                src={result.video.thumbnail}
                alt=""
                className="h-28 w-48 rounded-md object-cover"
              />
            )}
            <div className="min-w-0">
              <h2 className="truncate text-lg font-semibold">
                {result.video.title}
              </h2>
              <p className="text-muted-foreground text-sm">
                {result.video.uploader ?? t("home.unknownChannel")} ·{" "}
                {formatDuration(result.video.duration)}
              </p>
              <p className="text-muted-foreground mt-1 text-xs">
                {t("home.formatsAvailable", {
                  count: result.video.formats.length,
                })}
              </p>
            </div>
          </div>

          <FormatPicker
            value={format}
            onChange={setFormat}
            media={result.video}
          />

          <div className="flex justify-end">
            <Button onClick={() => void downloadVideo()}>
              <Download /> {t("home.addToQueue")}
            </Button>
          </div>
        </div>
      )}

      {result && !isVideo(result) && (
        <PlaylistView
          playlist={(result as { playlist: PlaylistInfo }).playlist}
          selected={selected}
          setSelected={setSelected}
          format={format}
          setFormat={setFormat}
          onDownload={() => void downloadPlaylist()}
        />
      )}
    </div>
  );
}

function PlaylistView({
  playlist,
  selected,
  setSelected,
  format,
  setFormat,
  onDownload,
}: {
  playlist: PlaylistInfo;
  selected: Set<number>;
  setSelected: (value: Set<number>) => void;
  format: FormatSelection;
  setFormat: (value: FormatSelection) => void;
  onDownload: () => void;
}) {
  const { t } = useTranslation();
  const selectAllRef = useRef<HTMLInputElement>(null);
  const allSelected =
    playlist.items.length > 0 && selected.size === playlist.items.length;
  const someSelected = selected.size > 0 && !allSelected;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someSelected;
    }
  }, [someSelected]);

  const toggleAll = () => {
    setSelected(
      allSelected
        ? new Set()
        : new Set(playlist.items.map((item) => item.index)),
    );
  };
  const totalDuration = playlist.items
    .filter((item) => selected.has(item.index))
    .reduce((sum, item) => sum + (item.duration ?? 0), 0);

  return (
    <div className="space-y-4">
      <div className="border-border bg-card flex items-center justify-between rounded-lg border p-4">
        <div>
          <h2 className="text-lg font-semibold">{playlist.title}</h2>
          <p className="text-muted-foreground text-sm">
            {playlist.uploader ?? t("common.unknown")} ·{" "}
            {t("home.playlistVideos", { count: playlist.items.length })}
          </p>
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-sm">
          <input
            ref={selectAllRef}
            type="checkbox"
            checked={allSelected}
            onChange={toggleAll}
            className="size-4"
          />
          {t("home.selectAll")}
        </label>
      </div>

      <FormatPicker value={format} onChange={setFormat} />

      <div className="border-border max-h-96 overflow-y-auto rounded-lg border">
        {playlist.items.map((item, position) => (
          <label
            key={`${item.id}-${item.index}-${position}`}
            className="border-border hover:bg-accent/40 flex cursor-pointer items-center gap-3 border-b px-4 py-3 last:border-b-0"
          >
            <input
              type="checkbox"
              checked={selected.has(item.index)}
              onChange={() => {
                const next = new Set(selected);
                if (next.has(item.index)) next.delete(item.index);
                else next.add(item.index);
                setSelected(next);
              }}
              className="size-4"
            />
            <span className="text-muted-foreground w-10 text-right text-xs">
              {item.index}
            </span>
            {item.thumbnail && (
              <img
                src={item.thumbnail}
                alt=""
                className="h-10 w-16 rounded object-cover"
              />
            )}
            <span className="min-w-0 flex-1 truncate text-sm">
              {item.title}
            </span>
            <span className="text-muted-foreground text-xs">
              {formatDuration(item.duration)}
            </span>
          </label>
        ))}
      </div>

      <div className="flex items-center justify-between">
        <p className="text-muted-foreground text-sm">
          {t("home.selectedSummary", {
            count: selected.size,
            duration: formatDuration(totalDuration),
          })}
        </p>
        <Button onClick={onDownload} disabled={selected.size === 0}>
          <Download /> {t("home.downloadSelected")}
        </Button>
      </div>
    </div>
  );
}
