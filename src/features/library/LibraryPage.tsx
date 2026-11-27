import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useShallow } from "zustand/react/shallow";
import { ExternalLink, FolderOpen, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatBytes, formatDuration } from "@/lib/format";
import { openFile, revealFile } from "@/lib/files";
import { useDownloadStore } from "@/stores/downloadStore";
import type { DownloadItem } from "@/lib/types";

type KindFilter = "all" | "video" | "audio";
type SortOrder = "recent" | "name" | "size";

const SORT_LABELS: Record<SortOrder, string> = {
  recent: "library.sortRecent",
  name: "library.sortName",
  size: "library.sortSize",
};

const FILTER_LABELS: Record<KindFilter, string> = {
  all: "library.filterAll",
  video: "library.filterVideo",
  audio: "library.filterAudio",
};

/** The element that actually scrolls the page (see AppShell). */
function getScrollElement() {
  return document.getElementById("main-scroll");
}

/** Match the grid breakpoints used before the list was virtualized. */
function columnCount() {
  if (window.matchMedia("(min-width: 1024px)").matches) return 3;
  if (window.matchMedia("(min-width: 640px)").matches) return 2;
  return 1;
}

function useColumnCount() {
  const [columns, setColumns] = useState(columnCount);
  useLayoutEffect(() => {
    const update = () => setColumns(columnCount());
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  return columns;
}

export function LibraryPage() {
  const { t } = useTranslation();
  // Only completed items are needed here. useShallow keeps the array stable
  // while other downloads report progress, so the grid does not re-render.
  const completed = useDownloadStore(
    useShallow((state) =>
      state.items.filter((item) => item.status === "completed"),
    ),
  );
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<KindFilter>("all");
  const [sort, setSort] = useState<SortOrder>("recent");
  const columns = useColumnCount();
  const listRef = useRef<HTMLDivElement>(null);
  const [scrollMargin, setScrollMargin] = useState(0);

  const normalized = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    return completed
      .filter((item) => kind === "all" || item.format.kind === kind)
      .filter((item) => {
        if (!normalized) return true;
        return (
          (item.title ?? "").toLowerCase().includes(normalized) ||
          (item.uploader ?? "").toLowerCase().includes(normalized) ||
          (item.playlistTitle ?? "").toLowerCase().includes(normalized)
        );
      })
      .sort((a, b) => compareItems(a, b, sort));
  }, [completed, kind, normalized, sort]);

  // The window scrolls <main>, not the library page itself, so tell the
  // virtualizer where the grid starts inside that scroll container.
  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual is safe here.
  const virtualizer = useVirtualizer({
    count: Math.ceil(filtered.length / columns),
    getScrollElement,
    estimateSize: () => 320,
    overscan: 4,
    scrollMargin,
  });

  useLayoutEffect(() => {
    const scroller = getScrollElement();
    const list = listRef.current;
    if (!scroller || !list) return;
    const measure = () => {
      setScrollMargin(
        list.getBoundingClientRect().top -
          scroller.getBoundingClientRect().top +
          scroller.scrollTop,
      );
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [filtered.length, columns]);

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">{t("library.title")}</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            {t("library.files", { count: completed.length })}
          </p>
        </div>
        <div className="relative w-72 max-w-full">
          <Search className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("library.searchPlaceholder")}
            aria-label={t("library.searchPlaceholder")}
            className="border-input bg-background focus-visible:ring-ring h-9 w-full rounded-md border pr-3 pl-9 text-sm shadow-sm outline-none focus-visible:ring-1"
          />
        </div>
      </header>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="border-border flex gap-1 rounded-md border p-1"
          role="group"
          aria-label={t("library.filterLabel")}
        >
          {(Object.keys(FILTER_LABELS) as KindFilter[]).map((option) => (
            <Button
              key={option}
              size="sm"
              variant={kind === option ? "secondary" : "ghost"}
              aria-pressed={kind === option}
              onClick={() => setKind(option)}
            >
              {t(FILTER_LABELS[option])}
            </Button>
          ))}
        </div>
        <label className="text-muted-foreground flex items-center gap-2 text-xs">
          {t("library.sort")}
          <select
            value={sort}
            onChange={(event) => setSort(event.target.value as SortOrder)}
            className="border-input bg-background focus-visible:ring-ring h-8 rounded-md border px-2 text-xs shadow-sm outline-none focus-visible:ring-1"
          >
            {(Object.keys(SORT_LABELS) as SortOrder[]).map((option) => (
              <option key={option} value={option}>
                {t(SORT_LABELS[option])}
              </option>
            ))}
          </select>
        </label>
      </div>

      {filtered.length === 0 && (
        <p className="border-border text-muted-foreground rounded-lg border border-dashed p-10 text-center text-sm">
          {completed.length === 0 ? t("library.empty") : t("library.noResults")}
        </p>
      )}

      {filtered.length > 0 && (
        <div
          ref={listRef}
          className="relative"
          style={{
            height: Math.max(virtualizer.getTotalSize() - scrollMargin, 0),
          }}
        >
          {virtualizer.getVirtualItems().map((row) => {
            const start = row.index * columns;
            return (
              <div
                key={row.key}
                data-index={row.index}
                ref={virtualizer.measureElement}
                className="absolute top-0 left-0 w-full pb-4"
                style={{
                  transform: `translateY(${row.start - scrollMargin}px)`,
                }}
              >
                <div
                  className="grid gap-4"
                  style={{
                    gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                  }}
                >
                  {filtered.slice(start, start + columns).map((item) => (
                    <LibraryCard key={item.id} item={item} />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

const LibraryCard = memo(function LibraryCard({
  item,
}: {
  item: DownloadItem;
}) {
  const { t } = useTranslation();
  return (
    <article className="border-border bg-card flex flex-col overflow-hidden rounded-lg border">
      {item.thumbnail ? (
        <img
          src={item.thumbnail}
          alt=""
          loading="lazy"
          decoding="async"
          className="aspect-video w-full object-cover"
        />
      ) : (
        <div className="bg-muted text-muted-foreground flex aspect-video w-full items-center justify-center text-xs">
          {item.format.kind === "audio" ? t("common.audio") : t("common.video")}
        </div>
      )}
      <div className="flex flex-1 flex-col gap-2 p-3">
        <h3 className="line-clamp-2 text-sm font-medium">
          {item.title ?? item.url}
        </h3>
        <p className="text-muted-foreground text-xs">
          {item.uploader ?? t("common.unknown")} ·{" "}
          {formatDuration(item.duration)} · {formatBytes(item.totalSize)}
        </p>
        {item.playlistTitle && (
          <p className="text-muted-foreground truncate text-xs">
            {item.playlistTitle}
          </p>
        )}
        <div className="mt-auto flex gap-1 pt-1">
          {item.outputPath && (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void openFile(item.outputPath!)}
              >
                <ExternalLink /> {t("common.open")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void revealFile(item.outputPath!)}
              >
                <FolderOpen /> {t("common.folder")}
              </Button>
            </>
          )}
        </div>
      </div>
    </article>
  );
});

function compareItems(a: DownloadItem, b: DownloadItem, sort: SortOrder) {
  if (sort === "name") {
    return (a.title ?? "").localeCompare(b.title ?? "");
  }
  if (sort === "size") {
    return (b.totalSize ?? 0) - (a.totalSize ?? 0);
  }
  return b.createdAt.localeCompare(a.createdAt);
}
