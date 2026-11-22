import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { ClipboardPaste, Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FormatPicker } from "@/components/download/FormatPicker";
import { api } from "@/lib/tauri";
import { formatDuration } from "@/lib/format";
import {
  DEFAULT_FORMAT,
  type FormatSelection,
  type MediaInfo,
  type MetadataResult,
  type PlaylistInfo,
} from "@/lib/types";
import { useDownloadStore } from "@/stores/downloadStore";

function isVideo(result: MetadataResult): result is { video: MediaInfo } {
  return "video" in result;
}

export function HomePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [url, setUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<MetadataResult | null>(null);
  const [format, setFormat] = useState<FormatSelection>(DEFAULT_FORMAT);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const queue = useDownloadStore((state) => state.queue);
  const queuePlaylist = useDownloadStore((state) => state.queuePlaylist);

  const pasteFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) setUrl(text.trim());
    } catch {
      toast.error(t("home.errors.clipboard"));
    }
  };

  const submit = async () => {
    const trimmed = url.trim();
    if (!trimmed) {
      toast.error(t("home.errors.emptyUrl"));
      return;
    }
    setLoading(true);
    try {
      const metadata = await api.fetchMetadata(trimmed);
      setResult(metadata);
      if ("playlist" in metadata) {
        setSelected(new Set(metadata.playlist.items.map((item) => item.index)));
      }
    } catch (error) {
      toast.error(t("home.errors.fetch"), { description: String(error) });
    } finally {
      setLoading(false);
    }
  };

  const downloadVideo = async () => {
    if (!result || !isVideo(result)) return;
    try {
      await queue({
        url: result.video.webpageUrl,
        format,
        title: result.video.title,
        thumbnail: result.video.thumbnail,
        uploader: result.video.uploader,
        duration: result.video.duration,
      });
      toast.success(t("home.toasts.queued"), {
        description: result.video.title,
      });
      setResult(null);
      setUrl("");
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
      setResult(null);
      setUrl("");
      navigate("/queue");
    } catch (error) {
      toast.error(t("home.errors.queuePlaylist"), {
        description: String(error),
      });
    }
  };

  const toggleAll = (playlist: PlaylistInfo) => {
    if (selected.size === playlist.items.length) {
      setSelected(new Set());
    } else {
      setSelected(new Set(playlist.items.map((item) => item.index)));
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-8">
      <header>
        <h1 className="text-2xl font-semibold">{t("home.title")}</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          {t("home.subtitle")}
        </p>
      </header>

      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <input
          id="url-input"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          placeholder={t("home.placeholder")}
          spellCheck={false}
          autoFocus
          aria-label={t("home.urlLabel")}
          className="border-input bg-background focus-visible:ring-ring h-10 flex-1 rounded-md border px-3 text-sm shadow-sm outline-none focus-visible:ring-1"
        />
        <Button
          type="button"
          variant="outline"
          onClick={() => void pasteFromClipboard()}
        >
          <ClipboardPaste />
          {t("home.paste")}
        </Button>
        <Button type="submit" disabled={loading}>
          {loading ? <Loader2 className="animate-spin" /> : <Download />}
          {loading ? t("home.fetching") : t("home.fetch")}
        </Button>
      </form>

      {!result && (
        <div className="border-border text-muted-foreground rounded-lg border border-dashed p-6 text-sm">
          <p className="text-foreground font-medium">{t("home.emptyTitle")}</p>
          <p className="mt-1">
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
          toggleAll={toggleAll}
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
  toggleAll,
  format,
  setFormat,
  onDownload,
}: {
  playlist: PlaylistInfo;
  selected: Set<number>;
  setSelected: (value: Set<number>) => void;
  toggleAll: (playlist: PlaylistInfo) => void;
  format: FormatSelection;
  setFormat: (value: FormatSelection) => void;
  onDownload: () => void;
}) {
  const { t } = useTranslation();
  const totalSize = playlist.items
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
        <Button variant="outline" onClick={() => toggleAll(playlist)}>
          {selected.size === playlist.items.length
            ? t("home.clearAll")
            : t("home.selectAll")}
        </Button>
      </div>

      <FormatPicker value={format} onChange={setFormat} />

      <div className="border-border max-h-96 overflow-y-auto rounded-lg border">
        {playlist.items.map((item) => (
          <label
            key={item.id}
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
            duration: formatDuration(totalSize),
          })}
        </p>
        <Button onClick={onDownload} disabled={selected.size === 0}>
          <Download /> {t("home.downloadSelected")}
        </Button>
      </div>
    </div>
  );
}
