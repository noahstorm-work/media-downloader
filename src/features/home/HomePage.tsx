import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useVirtualizer } from "@tanstack/react-virtual";
import { toast } from "sonner";
import {
  ClipboardCheck,
  ClipboardPaste,
  Download,
  Loader2,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import { confirm } from "@tauri-apps/plugin-dialog";
import { Button } from "@/components/ui/button";
import { DownloadDoctor } from "@/components/download/DownloadDoctor";
import { FormatPicker } from "@/components/download/FormatPicker";
import { diagnose } from "@/lib/doctor";
import { formatDuration } from "@/lib/format";
import { cn } from "@/lib/utils";
import { canonicalUrl, findDuplicate } from "@/lib/url";
import {
  hasVideoFormats,
  type DownloadStatus,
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

/** Pull links out of pasted text, keeping their order and dropping repeats. */
function extractLinks(text: string): string[] {
  const seen = new Set<string>();
  const links: string[] = [];
  for (const token of text.split(/\s+/)) {
    const cleaned = token.replace(/^[<("']+|[>)"',.]+$/g, "");
    if (!/^https?:\/\//i.test(cleaned) && !/^www\./i.test(cleaned)) continue;
    const link = /^www\./i.test(cleaned) ? "https://" + cleaned : cleaned;
    const key = canonicalUrl(link);
    if (seen.has(key)) continue;
    seen.add(key);
    links.push(link);
  }
  return links;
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
  const queueMany = useDownloadStore((state) => state.queueMany);
  const queuePlaylist = useDownloadStore((state) => state.queuePlaylist);
  const [dragging, setDragging] = useState(false);
  const [pendingLinks, setPendingLinks] = useState<string[]>([]);
  const [watchClipboard, setWatchClipboard] = useState(false);
  const urlInputRef = useRef<HTMLInputElement>(null);
  const multiRegionRef = useRef<HTMLDivElement>(null);
  const loadingRef = useRef<HTMLDivElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const userFetchRef = useRef(false);
  const diagnosis = error ? diagnose(error) : null;

  const duplicateWhere = (status: DownloadStatus) =>
    t(
      status === "downloading"
        ? "home.duplicateDownloading"
        : status === "paused"
          ? "home.duplicatePaused"
          : status === "completed"
            ? "home.duplicateCompleted"
            : "home.duplicateQueued",
    );

  const skippedMessage = (count: number) =>
    t(
      count === 1
        ? "home.duplicatesSkipped_one"
        : "home.duplicatesSkipped_other",
      { count },
    );

  // Pasting several links at once offers to queue them all instead of
  // silently truncating to one. A single link keeps the usual fetch flow.
  const applyText = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      const links = extractLinks(trimmed);
      if (links.length > 1) {
        setPendingLinks(links);
        setUrl("");
        return;
      }
      setPendingLinks([]);
      setUrl(links[0] ?? trimmed);
      urlInputRef.current?.focus();
    },
    [setUrl],
  );

  const startFetch = useCallback(() => {
    userFetchRef.current = true;
    void fetchMetadata();
  }, [fetchMetadata]);

  // A pasted batch gets its own review panel; move focus there so the next
  // Tab reaches Queue all instead of the (now empty) URL field.
  useEffect(() => {
    if (pendingLinks.length > 1) multiRegionRef.current?.focus();
  }, [pendingLinks.length]);

  // Retry buttons disappear while the lookup restarts; keep focus on the
  // loading status instead of letting it fall back to the document body.
  useEffect(() => {
    if (
      loading &&
      (!document.activeElement || document.activeElement === document.body)
    ) {
      loadingRef.current?.focus();
    }
  }, [loading]);

  // Finish a user-started lookup on its result or error, so keyboard and
  // screen-reader users land on the new content.
  useEffect(() => {
    if (loading || !userFetchRef.current) return;
    userFetchRef.current = false;
    if (result) {
      document.getElementById("home-result-heading")?.focus();
    } else if (error) {
      errorRef.current?.focus();
    }
  }, [error, loading, result]);

  const isUrlDrag = (event: DragEvent<HTMLElement>) => {
    const types = Array.from(event.dataTransfer.types);
    return types.includes("text/uri-list") || types.includes("text/plain");
  };

  const dropLink = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setDragging(false);
    // Browsers send "text/uri-list" for dragged links and "text/plain" for
    // dragged text; ignore uri-list comments and blank lines.
    const raw =
      event.dataTransfer.getData("text/uri-list") ||
      event.dataTransfer.getData("text/plain");
    const text = raw
      .split(/\r?\n/)
      .filter((line) => line && !line.startsWith("#"))
      .join("\n");
    if (!text.trim()) return;
    applyText(text);
  };

  const pasteFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) applyText(text);
    } catch {
      toast.error(t("home.errors.clipboard"));
    }
  };

  // Optional clipboard watching: when a link is copied, fill the field
  // without needing to switch back and click Paste.
  useEffect(() => {
    if (!watchClipboard) return;
    let cancelled = false;
    let last = "";
    let timer: number | undefined;
    const tick = async () => {
      if (cancelled) return;
      if (document.visibilityState === "visible") {
        try {
          const text = (await navigator.clipboard.readText()).trim();
          if (text && text !== last) {
            last = text;
            const links = extractLinks(text);
            if (links.length > 0) applyText(text);
          }
        } catch {
          if (!cancelled) {
            toast.error(t("home.watchClipboardDenied"));
            setWatchClipboard(false);
          }
          return;
        }
      }
      if (!cancelled) timer = window.setTimeout(tick, 1500);
    };
    void tick();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [applyText, t, watchClipboard]);

  const queueAllLinks = async () => {
    const links = pendingLinks;
    if (links.length === 0) return;
    const existing = useDownloadStore.getState().items;
    const duplicates = links.filter((link) => findDuplicate(link, existing));
    let toQueue = links;
    if (duplicates.length > 0) {
      let queueAnyway: boolean;
      try {
        queueAnyway = await confirm(
          t(
            duplicates.length === 1
              ? "home.duplicateMulti_one"
              : "home.duplicateMulti_other",
            { count: duplicates.length },
          ),
          {
            title: t("home.duplicateTitle"),
            kind: "warning",
            okLabel: t("common.queueAnyway"),
            cancelLabel: t("common.skipDuplicates"),
          },
        );
      } catch {
        return;
      }
      if (!queueAnyway) {
        toQueue = links.filter((link) => !findDuplicate(link, existing));
        if (toQueue.length === 0) {
          toast.info(t("home.duplicatesAllSkipped"));
          setPendingLinks([]);
          return;
        }
      }
    }
    const skipped = links.length - toQueue.length;
    const { queued, failed } = await queueMany(
      toQueue.map((link) => ({ url: link, format })),
    );
    if (queued === 0) {
      toast.error(
        t("home.multiFailed_other", { count: toQueue.length, failed }),
      );
    } else if (failed === 0) {
      const note = skipped > 0 ? skippedMessage(skipped) : undefined;
      toast.success(
        t(queued === 1 ? "home.multiQueued_one" : "home.multiQueued_other", {
          count: queued,
        }),
        note ? { description: note } : undefined,
      );
    } else {
      toast.warning(t("home.multiFailed_other", { count: queued, failed }));
    }
    setPendingLinks([]);
    if (queued > 0) navigate("/queue");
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
      applyText(text);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [applyText]);

  const downloadVideo = async () => {
    if (!result || !isVideo(result)) return;
    // A track page has no video stream; queue it as audio even if the last
    // remembered choice was a video preset.
    const formatForSource = hasVideoFormats(result.video)
      ? format
      : { ...format, kind: "audio" as const };
    const duplicate = findDuplicate(
      result.video.webpageUrl,
      useDownloadStore.getState().items,
    );
    if (duplicate) {
      let queueAnyway: boolean;
      try {
        queueAnyway = await confirm(
          t("home.duplicateSingle", {
            where: duplicateWhere(duplicate.status),
          }),
          {
            title: t("home.duplicateTitle"),
            kind: "warning",
            okLabel: t("common.queueAnyway"),
            cancelLabel: t("common.cancel"),
          },
        );
      } catch {
        return;
      }
      if (!queueAnyway) return;
    }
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
    const allItems = playlist.items.filter((item) => selected.has(item.index));
    if (allItems.length === 0) {
      toast.error(t("home.errors.noSelection"));
      return;
    }
    const existing = useDownloadStore.getState().items;
    const duplicates = allItems.filter((item) =>
      findDuplicate(item.webpageUrl, existing),
    );
    let items = allItems;
    let skipped = 0;
    if (duplicates.length > 0) {
      let queueAnyway: boolean;
      try {
        queueAnyway = await confirm(
          t(
            duplicates.length === 1
              ? "home.duplicatePlaylist_one"
              : "home.duplicatePlaylist_other",
            { count: duplicates.length },
          ),
          {
            title: t("home.duplicateTitle"),
            kind: "warning",
            okLabel: t("common.queueAnyway"),
            cancelLabel: t("common.skipDuplicates"),
          },
        );
      } catch {
        return;
      }
      if (!queueAnyway) {
        items = allItems.filter(
          (item) => !findDuplicate(item.webpageUrl, existing),
        );
        skipped = allItems.length - items.length;
        if (items.length === 0) {
          toast.info(t("home.duplicatePlaylistAllSkipped"));
          return;
        }
      }
    }
    try {
      await queuePlaylist({
        playlistId: playlist.id,
        playlistTitle: playlist.title,
        sourceUrl: playlist.sourceUrl,
        format,
        items: items.map((item) => ({
          id: item.id,
          url: item.webpageUrl,
          title: item.title,
          thumbnail: item.thumbnail,
          uploader: item.uploader,
          duration: item.duration,
          index: item.index,
        })),
      });
      toast.success(t("home.toasts.queuedCount", { count: items.length }), {
        description:
          skipped > 0
            ? `${playlist.title} \u00b7 ${skippedMessage(skipped)}`
            : playlist.title,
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
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              reset();
              urlInputRef.current?.focus();
            }}
          >
            <X aria-hidden="true" /> {t("home.clear")}
          </Button>
        )}
      </header>

      <div role="status" aria-live="polite" className="sr-only">
        {pendingLinks.length > 1
          ? t(
              pendingLinks.length === 1
                ? "home.multiTitle_one"
                : "home.multiTitle_other",
              { count: pendingLinks.length },
            )
          : ""}
      </div>

      <form
        className="flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          startFetch();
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
              "border-input bg-background focus-visible:ring-ring h-11 w-full rounded-md border py-2 pr-12 pl-3 text-sm shadow-sm focus-visible:ring-2 focus-visible:outline-none",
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
              className="text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:ring-ring absolute top-1/2 right-0.5 flex size-11 -translate-y-1/2 items-center justify-center rounded transition-colors focus-visible:ring-2 focus-visible:outline-none"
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
        <Button
          type="button"
          variant={watchClipboard ? "secondary" : "outline"}
          aria-pressed={watchClipboard}
          title={
            watchClipboard
              ? t("home.watchClipboardOn")
              : t("home.watchClipboardOff")
          }
          onClick={() => setWatchClipboard((value) => !value)}
        >
          <ClipboardCheck aria-hidden="true" />
          {t("home.watchClipboard")}
        </Button>
        {loading && (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              void cancelFetch();
              urlInputRef.current?.focus();
            }}
          >
            <X aria-hidden="true" /> {t("home.cancel")}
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

      {pendingLinks.length > 1 && (
        <div
          ref={multiRegionRef}
          role="region"
          aria-label={t("home.multiLabel")}
          tabIndex={-1}
          className="border-border bg-card focus-visible:ring-ring flex flex-wrap items-start gap-4 rounded-lg border p-4 focus-visible:ring-2 focus-visible:outline-none"
        >
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">
              {t(
                pendingLinks.length === 1
                  ? "home.multiTitle_one"
                  : "home.multiTitle_other",
                { count: pendingLinks.length },
              )}
            </p>
            <p className="text-muted-foreground mt-0.5 text-xs">
              {t("home.multiHint")}
            </p>
            <ul className="text-muted-foreground mt-2 max-h-24 space-y-0.5 overflow-y-auto text-xs">
              {pendingLinks.map((link) => (
                <li key={link} className="truncate">
                  {link}
                </li>
              ))}
            </ul>
          </div>
          <div className="flex shrink-0 gap-2">
            <Button size="sm" onClick={() => void queueAllLinks()}>
              <Download aria-hidden="true" /> {t("home.multiQueueAll")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setPendingLinks([]);
                urlInputRef.current?.focus();
              }}
            >
              <X aria-hidden="true" /> {t("home.multiClear")}
            </Button>
          </div>
        </div>
      )}

      {dragging && (
        <div className="border-primary/60 bg-primary/5 text-primary rounded-lg border-2 border-dashed p-4 text-sm font-medium">
          {t("home.dropHint")}
        </div>
      )}

      {loading && (
        <div
          ref={loadingRef}
          role="status"
          aria-live="polite"
          tabIndex={-1}
          className="border-border text-muted-foreground focus-visible:ring-ring flex items-center gap-3 rounded-lg border border-dashed p-6 text-sm focus-visible:ring-2 focus-visible:outline-none"
        >
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          {t("home.fetchingHint")}
        </div>
      )}

      {error &&
        !loading &&
        (diagnosis ? (
          <div
            ref={errorRef}
            tabIndex={-1}
            className="border-border bg-card focus-visible:ring-ring space-y-3 rounded-lg border p-4 focus-visible:ring-2 focus-visible:outline-none"
          >
            <DownloadDoctor rawLog={error} url={url} onRetry={startFetch} />
            <details className="text-muted-foreground text-xs">
              <summary className="inline-flex min-h-11 cursor-pointer items-center select-none">
                {t("home.rawLog")}
              </summary>
              <p className="bg-muted mt-1 max-h-32 overflow-y-auto rounded p-2 break-words whitespace-pre-wrap">
                {error}
              </p>
            </details>
            {!diagnosis.actions.includes("retry") && (
              <Button size="sm" variant="outline" onClick={startFetch}>
                <RotateCcw aria-hidden="true" /> {t("home.retry")}
              </Button>
            )}
          </div>
        ) : (
          <div
            ref={errorRef}
            role="alert"
            tabIndex={-1}
            className="border-destructive/40 bg-destructive/5 focus-visible:ring-ring rounded-lg border p-4 focus-visible:ring-2 focus-visible:outline-none"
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
              onClick={startFetch}
            >
              <RotateCcw aria-hidden="true" /> {t("home.retry")}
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
              <h2
                id="home-result-heading"
                tabIndex={-1}
                className="truncate text-lg font-semibold focus-visible:outline-none"
              >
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
              <Download aria-hidden="true" /> {t("home.addToQueue")}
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
  setSelected: (
    value: Set<number> | ((current: Set<number>) => Set<number>),
  ) => void;
  format: FormatSelection;
  setFormat: (value: FormatSelection) => void;
  onDownload: () => void;
}) {
  const { t } = useTranslation();
  const selectAllRef = useRef<HTMLInputElement>(null);
  const filterInputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  // Anchor for Shift-click range selection, as a position in the visible list.
  const lastClickedRef = useRef<number | null>(null);
  const skipChangeRef = useRef(false);
  const [filter, setFilter] = useState("");
  const normalized = filter.trim().toLowerCase();
  const visible = useMemo(
    () =>
      playlist.items.filter(
        (item) => !normalized || item.title.toLowerCase().includes(normalized),
      ),
    [normalized, playlist.items],
  );

  const allSelected =
    playlist.items.length > 0 && selected.size === playlist.items.length;
  const someSelected = selected.size > 0 && !allSelected;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someSelected;
    }
  }, [someSelected]);

  // Filtering changes what each visible row means, so a range anchor from the
  // previous list would select the wrong videos.
  useEffect(() => {
    lastClickedRef.current = null;
    scrollRef.current?.scrollTo({ top: 0 });
  }, [normalized]);

  const toggleAll = () => {
    lastClickedRef.current = null;
    setSelected((current) =>
      current.size === playlist.items.length
        ? new Set()
        : new Set(playlist.items.map((item) => item.index)),
    );
  };
  const totalDuration = playlist.items
    .filter((item) => selected.has(item.index))
    .reduce((sum, item) => sum + (item.duration ?? 0), 0);
  const totalDurationLabel =
    totalDuration > 0 ? formatDuration(totalDuration) : "0:00";

  // The list scrolls inside its own box, so it is the virtualizer scroller.
  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual is safe here.
  const virtualizer = useVirtualizer({
    count: visible.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 65,
    overscan: 6,
  });

  return (
    <div className="space-y-4">
      <div className="border-border bg-card flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4">
        <div>
          <h2
            id="home-result-heading"
            tabIndex={-1}
            className="text-lg font-semibold focus-visible:outline-none"
          >
            {playlist.title}
          </h2>
          <p className="text-muted-foreground text-sm tabular-nums">
            {playlist.uploader ?? t("common.unknown")} ·{" "}
            {t("home.playlistVideos", { count: playlist.items.length })}
          </p>
        </div>
        <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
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

      <div className="relative">
        <Search
          className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2"
          aria-hidden="true"
        />
        <input
          ref={filterInputRef}
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && filter) {
              event.preventDefault();
              setFilter("");
            }
          }}
          data-search-input
          placeholder={t("home.filterPlaylist")}
          aria-label={t("home.filterPlaylist")}
          className="border-input bg-background focus-visible:ring-ring h-11 w-full rounded-md border pr-12 pl-9 text-sm shadow-sm focus-visible:ring-2 focus-visible:outline-none"
        />
        {filter && (
          <button
            type="button"
            onClick={() => {
              setFilter("");
              filterInputRef.current?.focus();
            }}
            aria-label={t("home.clearFilter")}
            title={t("home.clearFilter")}
            className="text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:ring-ring absolute top-1/2 right-0.5 flex size-11 -translate-y-1/2 items-center justify-center rounded transition-colors focus-visible:ring-2 focus-visible:outline-none"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        )}
      </div>

      <div
        ref={scrollRef}
        className="border-border h-96 overflow-y-auto rounded-lg border"
      >
        {visible.length === 0 ? (
          <p className="text-muted-foreground p-6 text-center text-sm">
            {t("home.noPlaylistMatches")}
          </p>
        ) : (
          <div
            className="relative"
            style={{ height: virtualizer.getTotalSize() }}
          >
            {virtualizer.getVirtualItems().map((row) => {
              const item = visible[row.index];
              if (!item) return null;
              return (
                <label
                  key={item.id + "-" + item.index}
                  data-index={row.index}
                  ref={virtualizer.measureElement}
                  style={{ transform: `translateY(${row.start}px)` }}
                  className="border-border hover:bg-accent/40 absolute top-0 left-0 flex w-full cursor-pointer items-center gap-3 border-b px-4 py-3"
                >
                  <input
                    type="checkbox"
                    checked={selected.has(item.index)}
                    onClick={(event) => {
                      if (event.shiftKey && lastClickedRef.current !== null) {
                        event.preventDefault();
                        // React still fires onChange for this click; skip
                        // that single toggle so the range selection stands.
                        skipChangeRef.current = true;
                        queueMicrotask(() => {
                          skipChangeRef.current = false;
                        });
                        const from = Math.min(
                          lastClickedRef.current,
                          row.index,
                        );
                        const to = Math.max(lastClickedRef.current, row.index);
                        setSelected((current) => {
                          const next = new Set(current);
                          for (
                            let position = from;
                            position <= to;
                            position += 1
                          ) {
                            const entry = visible[position];
                            if (entry) next.add(entry.index);
                          }
                          return next;
                        });
                        return;
                      }
                      lastClickedRef.current = row.index;
                    }}
                    onChange={() => {
                      if (skipChangeRef.current) return;
                      setSelected((current) => {
                        const next = new Set(current);
                        if (next.has(item.index)) next.delete(item.index);
                        else next.add(item.index);
                        return next;
                      });
                    }}
                    aria-label={t("queue.selectRow", { title: item.title })}
                    className="size-4"
                  />
                  <span className="text-muted-foreground w-10 text-right text-xs tabular-nums">
                    {item.index}
                  </span>
                  {item.thumbnail && (
                    <img
                      src={item.thumbnail}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      className="h-10 w-16 rounded object-cover"
                    />
                  )}
                  <span className="min-w-0 flex-1 truncate text-sm">
                    {item.title}
                  </span>
                  <span className="text-muted-foreground text-xs tabular-nums">
                    {formatDuration(item.duration)}
                  </span>
                </label>
              );
            })}
          </div>
        )}
      </div>

      <div className="border-border bg-card/95 sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 shadow-sm backdrop-blur">
        <p className="text-muted-foreground text-sm tabular-nums">
          {t("home.selectedSummary", {
            count: selected.size,
            duration: totalDurationLabel,
          })}
        </p>
        <div className="flex items-center gap-2">
          {selected.size > 0 && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                lastClickedRef.current = null;
                setSelected(new Set());
                selectAllRef.current?.focus();
              }}
            >
              <X aria-hidden="true" /> {t("home.clearSelection")}
            </Button>
          )}
          <Button onClick={onDownload} disabled={selected.size === 0}>
            <Download aria-hidden="true" /> {t("home.downloadSelected")}
          </Button>
        </div>
      </div>
    </div>
  );
}
