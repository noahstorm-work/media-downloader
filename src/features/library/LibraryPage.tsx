import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useShallow } from "zustand/react/shallow";
import {
  ChevronDown,
  Download,
  ExternalLink,
  Folder,
  FolderOpen,
  Link,
  RefreshCw,
  RotateCcw,
  Search,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { confirm } from "@tauri-apps/plugin-dialog";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ContextMenu, MenuItem } from "@/components/ui/context-menu";
import { contextMenuAnchor, isContextMenuKey } from "@/lib/contextMenu";
import { api } from "@/lib/tauri";
import { formatBytes, formatDuration } from "@/lib/format";
import { openFile, revealFile } from "@/lib/files";
import { findDuplicate } from "@/lib/url";
import { cn } from "@/lib/utils";
import { useDownloadStore } from "@/stores/downloadStore";
import { useFavoritesStore } from "@/lib/favorites";
import {
  groupPlaylistItems,
  sortPlaylistGroups,
  type LibrarySort,
  type PlaylistGroup,
} from "./grouping";
import type { DownloadItem } from "@/lib/types";
import { PlaylistSyncDialog } from "./PlaylistSyncDialog";

type KindFilter = "all" | "video" | "audio";

const SORT_LABELS: Record<LibrarySort, string> = {
  recent: "library.sortRecent",
  name: "library.sortName",
  size: "library.sortSize",
};

const FILTER_LABELS: Record<KindFilter, string> = {
  all: "library.filterAll",
  video: "library.filterVideo",
  audio: "library.filterAudio",
};

/** One row of the virtualized list: a folder card, a heading or a card grid. */
type LibraryRow =
  | { kind: "folder"; key: string; group: PlaylistGroup; open: boolean }
  | { kind: "grid"; key: string; items: DownloadItem[] }
  | { kind: "label"; key: string; label: string };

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

function pushGridRows(
  rows: LibraryRow[],
  key: string,
  items: DownloadItem[],
  columns: number,
) {
  for (let start = 0; start < items.length; start += columns) {
    rows.push({
      kind: "grid",
      key: `${key}:${start}`,
      items: items.slice(start, start + columns),
    });
  }
}

export function LibraryPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  // Only completed items are needed here. useShallow keeps the array stable
  // while other downloads report progress, so the grid does not re-render.
  const completed = useDownloadStore(
    useShallow((state) =>
      state.items.filter((item) => item.status === "completed"),
    ),
  );
  // Search, filters and sort live in the URL so a reload or a shared link
  // keeps the view the user was looking at.
  const [searchParams, setSearchParams] = useSearchParams();
  const query = searchParams.get("q") ?? "";
  const rawKind = searchParams.get("kind");
  const kind: KindFilter =
    rawKind === "video" || rawKind === "audio" ? rawKind : "all";
  const rawSort = searchParams.get("sort");
  const sort: LibrarySort =
    rawSort === "name" || rawSort === "size" ? rawSort : "recent";
  const onlyFavorites = searchParams.get("favorites") === "1";
  const setParam = useCallback(
    (key: string, value: string, fallback: string) => {
      setSearchParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          if (!value || value === fallback) next.delete(key);
          else next.set(key, value);
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );
  const setQuery = useCallback(
    (value: string) => setParam("q", value, ""),
    [setParam],
  );
  const setKind = useCallback(
    (value: KindFilter) => setParam("kind", value === "all" ? "" : value, ""),
    [setParam],
  );
  const setSort = useCallback(
    (value: LibrarySort) =>
      setParam("sort", value === "recent" ? "" : value, ""),
    [setParam],
  );
  const setOnlyFavorites = useCallback(
    (value: boolean | ((current: boolean) => boolean)) => {
      const next = typeof value === "function" ? value(onlyFavorites) : value;
      setParam("favorites", next ? "1" : "", "");
    },
    [onlyFavorites, setParam],
  );
  // Clear every filter in one URL update; separate calls would each build on
  // the same previous params and only the last would stick.
  const resetFilters = useCallback(() => {
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.delete("q");
        next.delete("kind");
        next.delete("favorites");
        return next;
      },
      { replace: true },
    );
  }, [setSearchParams]);

  // Completed files that were moved or deleted outside the app.
  const [missingIds, setMissingIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const completedSignature = useMemo(
    () =>
      completed
        .map((item) => item.id + ":" + (item.outputPath ?? ""))
        .join("|"),
    [completed],
  );
  useEffect(() => {
    let cancelled = false;
    const check = async () => {
      try {
        const ids = await api.missingDownloads();
        if (!cancelled) setMissingIds(new Set(ids));
      } catch {
        // An older backend or a test bridge without the command: assume the
        // files are still where the library expects them.
      }
    };
    void check();
    window.addEventListener("focus", check);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", check);
    };
  }, [completedSignature]);
  const missingCount = useMemo(
    () => completed.filter((item) => missingIds.has(item.id)).length,
    [completed, missingIds],
  );
  const removeMany = useDownloadStore((state) => state.removeMany);

  const downloadAgain = useCallback(
    async (item: DownloadItem) => {
      const duplicate = findDuplicate(
        item.url,
        useDownloadStore.getState().items,
        {
          statuses: ["queued", "downloading", "paused"],
          ignoreIds: new Set([item.id]),
        },
      );
      if (duplicate) {
        let queueAnyway: boolean;
        try {
          queueAnyway = await confirm(t("library.duplicateActive"), {
            title: t("library.duplicateTitle"),
            kind: "warning",
            okLabel: t("common.queueAnyway"),
            cancelLabel: t("common.cancel"),
          });
        } catch {
          return;
        }
        if (!queueAnyway) return;
      }
      try {
        await useDownloadStore.getState().queue({
          url: item.url,
          format: item.format,
          title: item.title,
          thumbnail: item.thumbnail,
          uploader: item.uploader,
          duration: item.duration,
          playlistId: item.playlistId,
          playlistIndex: item.playlistIndex,
          playlistTitle: item.playlistTitle,
        });
        toast.success(t("library.requeued", { title: item.title ?? item.url }));
      } catch (error) {
        toast.error(t("library.requeueFailed"), {
          description: String(error),
        });
      }
    },
    [t],
  );

  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    item: DownloadItem;
    focusTarget: HTMLElement;
  } | null>(null);
  const [syncGroup, setSyncGroup] = useState<PlaylistGroup | null>(null);
  const openSync = useCallback((group: PlaylistGroup) => {
    setSyncGroup(group);
  }, []);
  const closeSync = useCallback(() => setSyncGroup(null), []);
  const closeContextMenu = useCallback(() => setContextMenu(null), []);
  const openContextMenu = useCallback(
    (
      event: React.MouseEvent<HTMLElement> | React.KeyboardEvent<HTMLElement>,
      item: DownloadItem,
    ) => {
      setContextMenu({ ...contextMenuAnchor(event), item });
    },
    [],
  );
  const copyLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success(t("common.copied"));
    } catch {
      // Clipboard permission can be denied; ignore.
    }
  };

  const removeMissing = async () => {
    const ids = completed
      .filter((item) => missingIds.has(item.id))
      .map((item) => item.id);
    if (ids.length === 0) return;
    try {
      const ok = await confirm(
        t("library.removeMissingConfirm", { count: ids.length }),
        { title: t("library.removeMissing"), kind: "warning" },
      );
      if (!ok) return;
      await removeMany(ids);
      toast.success(
        t(
          ids.length === 1
            ? "library.missingRemoved_one"
            : "library.missingRemoved_other",
          { count: ids.length },
        ),
      );
      searchRef.current?.focus();
    } catch (error) {
      toast.error(t("library.removeMissingFailed"), {
        description: String(error),
      });
    }
  };
  const favoriteIds = useFavoritesStore((state) => state.ids);
  const toggleFavorite = useFavoritesStore((state) => state.toggle);
  const favorites = useMemo(() => new Set(favoriteIds), [favoriteIds]);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const columns = useColumnCount();
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [scrollMargin, setScrollMargin] = useState(0);

  const normalized = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    return completed
      .filter((item) => kind === "all" || item.format.kind === kind)
      .filter((item) => !onlyFavorites || favorites.has(item.id))
      .filter((item) => {
        if (!normalized) return true;
        return (
          (item.title ?? "").toLowerCase().includes(normalized) ||
          (item.uploader ?? "").toLowerCase().includes(normalized) ||
          (item.playlistTitle ?? "").toLowerCase().includes(normalized)
        );
      })
      .sort((a, b) => compareItems(a, b, sort));
  }, [completed, favorites, kind, normalized, onlyFavorites, sort]);

  // Playlist downloads become folders; loose files keep the flat grid.
  const { playlists, singles } = useMemo(
    () => groupPlaylistItems(filtered),
    [filtered],
  );
  const sortedPlaylists = useMemo(
    () => sortPlaylistGroups(playlists, sort),
    [playlists, sort],
  );

  // While searching, open every folder so matches are visible immediately.
  const searching = normalized.length > 0;
  // Only show the favorites-specific empty state when the filter itself is
  // what hides everything; a search inside favorites still reads as "no match".
  const favoriteFilterEmpty = onlyFavorites && favorites.size === 0;

  const rows = useMemo(() => {
    const next: LibraryRow[] = [];
    if (sortedPlaylists.length > 0) {
      next.push({
        kind: "label",
        key: "label:playlists",
        label: t("library.playlists"),
      });
    }
    for (const group of sortedPlaylists) {
      next.push({
        kind: "folder",
        key: `folder:${group.id}`,
        group,
        open: searching || expanded.has(group.id),
      });
      if (searching || expanded.has(group.id)) {
        pushGridRows(next, `folder:${group.id}`, group.items, columns);
      }
    }
    if (singles.length > 0) {
      if (sortedPlaylists.length > 0) {
        next.push({
          kind: "label",
          key: "label:singles",
          label: t("library.otherFiles", { count: singles.length }),
        });
      }
      pushGridRows(next, "singles", singles, columns);
    }
    return next;
  }, [columns, expanded, searching, singles, sortedPlaylists, t]);

  const toggleGroup = useCallback((id: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const everyFolderOpen =
    sortedPlaylists.length > 0 &&
    sortedPlaylists.every((group) => expanded.has(group.id));
  const toggleEveryFolder = () => {
    setExpanded(
      everyFolderOpen
        ? new Set()
        : new Set(sortedPlaylists.map((group) => group.id)),
    );
  };

  // The window scrolls <main>, not the library page itself, so tell the
  // virtualizer where the grid starts inside that scroll container.
  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual is safe here.
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement,
    estimateSize: (index) =>
      rows[index]?.kind === "grid"
        ? 340
        : rows[index]?.kind === "label"
          ? 40
          : 88,
    overscan: 4,
    scrollMargin,
  });

  // Heights are cached per index; opening a folder moves every row below it.
  useLayoutEffect(() => {
    virtualizer.measure();
  }, [columns, expanded, searching, sort, virtualizer]);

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
  }, [rows.length, columns]);

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">{t("library.title")}</h1>
          <p className="text-muted-foreground mt-1 text-sm tabular-nums">
            {t("library.files", { count: filtered.length })}
          </p>
        </div>
        <div className="relative w-72 max-w-full">
          <Search
            className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2"
            aria-hidden="true"
          />
          <input
            ref={searchRef}
            data-search-input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && query) {
                event.preventDefault();
                setQuery("");
              }
            }}
            placeholder={t("library.searchPlaceholder")}
            aria-label={t("library.searchPlaceholder")}
            className="border-input bg-background focus-visible:ring-ring h-11 w-full rounded-md border pr-12 pl-9 text-sm shadow-sm focus-visible:ring-2 focus-visible:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                searchRef.current?.focus();
              }}
              aria-label={t("library.clearSearch")}
              title={t("library.clearSearch")}
              className="text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:ring-ring absolute top-1/2 right-0.5 flex size-11 -translate-y-1/2 items-center justify-center rounded transition-colors focus-visible:ring-2 focus-visible:outline-none"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </header>

      <div
        className={cn(
          missingCount > 0
            ? "flex flex-wrap items-center gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-4"
            : "sr-only",
        )}
      >
        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="min-w-0 flex-1"
        >
          {missingCount > 0 && (
            <>
              <p className="text-sm font-medium tabular-nums">
                {t(
                  missingCount === 1
                    ? "library.missingTitle_one"
                    : "library.missingTitle_other",
                  { count: missingCount },
                )}
              </p>
              <p className="text-muted-foreground mt-0.5 text-xs">
                {t("library.missingHint")}
              </p>
            </>
          )}
        </div>
        {missingCount > 0 && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void removeMissing()}
          >
            <Trash2 aria-hidden="true" /> {t("library.removeMissing")}
          </Button>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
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
          <Button
            size="sm"
            variant={onlyFavorites ? "secondary" : "ghost"}
            aria-pressed={onlyFavorites}
            onClick={() => setOnlyFavorites((value) => !value)}
          >
            <Star
              className={cn(onlyFavorites && "fill-current")}
              aria-hidden="true"
            />
            {t("library.favorites")}
          </Button>
        </div>
        <div className="flex items-center gap-2">
          {sortedPlaylists.length > 0 && !searching && (
            <Button variant="ghost" size="sm" onClick={toggleEveryFolder}>
              <ChevronDown
                aria-hidden="true"
                className={cn(
                  "transition-transform",
                  everyFolderOpen && "rotate-180",
                )}
              />
              {everyFolderOpen
                ? t("library.collapseAll")
                : t("library.expandAll")}
            </Button>
          )}
          <label className="text-muted-foreground flex min-h-11 items-center gap-2 text-xs">
            {t("library.sort")}
            <select
              value={sort}
              onChange={(event) => setSort(event.target.value as LibrarySort)}
              className="border-input bg-background focus-visible:ring-ring h-11 rounded-md border px-2 text-xs shadow-sm focus-visible:ring-2 focus-visible:outline-none"
            >
              {(Object.keys(SORT_LABELS) as LibrarySort[]).map((option) => (
                <option key={option} value={option}>
                  {t(SORT_LABELS[option])}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {filtered.length === 0 && (
        <div className="border-border bg-card/50 flex flex-col items-center rounded-xl border border-dashed p-10 text-center">
          <div className="bg-muted text-muted-foreground flex size-12 items-center justify-center rounded-full">
            {completed.length === 0 ? (
              <Download className="size-5" aria-hidden="true" />
            ) : favoriteFilterEmpty ? (
              <Star className="size-5" aria-hidden="true" />
            ) : (
              <Search className="size-5" aria-hidden="true" />
            )}
          </div>
          <p className="text-foreground mt-3 text-sm font-medium">
            {completed.length === 0
              ? t("library.emptyTitle")
              : favoriteFilterEmpty
                ? t("library.favoritesEmptyTitle")
                : t("library.noResults")}
          </p>
          <p className="text-muted-foreground mt-1 max-w-sm text-sm">
            {completed.length === 0
              ? t("library.empty")
              : favoriteFilterEmpty
                ? t("library.favoritesEmptyHint")
                : t("library.noResultsHint")}
          </p>
          {completed.length === 0 ? (
            <Button className="mt-4" onClick={() => navigate("/")}>
              <Download aria-hidden="true" /> {t("library.emptyAction")}
            </Button>
          ) : (
            <Button
              className="mt-4"
              variant="outline"
              size="sm"
              onClick={() => {
                resetFilters();
                searchRef.current?.focus();
              }}
            >
              <X aria-hidden="true" /> {t("library.resetFilters")}
            </Button>
          )}
        </div>
      )}

      {rows.length > 0 && (
        <div
          ref={listRef}
          className="relative"
          style={{
            height: Math.max(virtualizer.getTotalSize() - scrollMargin, 0),
          }}
        >
          {virtualizer.getVirtualItems().map((row) => {
            const entry = rows[row.index];
            if (!entry) return null;
            return (
              <div
                key={entry.key}
                data-index={row.index}
                ref={virtualizer.measureElement}
                className="absolute top-0 left-0 w-full pb-4"
                style={{
                  transform: `translateY(${row.start - scrollMargin}px)`,
                }}
              >
                {entry.kind === "folder" && (
                  <PlaylistFolder
                    group={entry.group}
                    open={entry.open}
                    onToggle={toggleGroup}
                    onSync={openSync}
                  />
                )}
                {entry.kind === "label" && (
                  <h2 className="text-muted-foreground px-1 text-sm font-medium">
                    {entry.label}
                  </h2>
                )}
                {entry.kind === "grid" && (
                  <div
                    className="grid gap-4"
                    style={{
                      gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                    }}
                  >
                    {entry.items.map((item) => (
                      <LibraryCard
                        key={item.id}
                        item={item}
                        favorite={favorites.has(item.id)}
                        missing={missingIds.has(item.id)}
                        onToggleFavorite={toggleFavorite}
                        onDownloadAgain={downloadAgain}
                        onContextMenu={openContextMenu}
                      />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {syncGroup && (
        <PlaylistSyncDialog group={syncGroup} onClose={closeSync} />
      )}

      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          label={t("library.cardActions", {
            title: contextMenu.item.title ?? contextMenu.item.url,
          })}
          onClose={closeContextMenu}
          returnFocus={contextMenu.focusTarget}
        >
          {contextMenu.item.outputPath &&
            !missingIds.has(contextMenu.item.id) && (
              <>
                <MenuItem
                  icon={ExternalLink}
                  onClick={() => {
                    const path = contextMenu.item.outputPath;
                    closeContextMenu();
                    if (path) void openFile(path);
                  }}
                >
                  {t("common.open")}
                </MenuItem>
                <MenuItem
                  icon={FolderOpen}
                  onClick={() => {
                    const path = contextMenu.item.outputPath;
                    closeContextMenu();
                    if (path) void revealFile(path);
                  }}
                >
                  {t("common.folder")}
                </MenuItem>
              </>
            )}
          <MenuItem
            icon={RotateCcw}
            onClick={() => {
              const item = contextMenu.item;
              closeContextMenu();
              void downloadAgain(item);
            }}
          >
            {t("library.downloadAgain")}
          </MenuItem>
          <MenuItem
            icon={Link}
            onClick={() => {
              const url = contextMenu.item.url;
              closeContextMenu();
              void copyLink(url);
            }}
          >
            {t("common.copyLink")}
          </MenuItem>
          <MenuItem
            icon={Star}
            onClick={() => {
              const id = contextMenu.item.id;
              closeContextMenu();
              toggleFavorite(id);
            }}
          >
            {favorites.has(contextMenu.item.id)
              ? t("library.removeFavorite")
              : t("library.addFavorite")}
          </MenuItem>
        </ContextMenu>
      )}
    </div>
  );
}

const PlaylistFolder = memo(function PlaylistFolder({
  group,
  open,
  onToggle,
  onSync,
}: {
  group: PlaylistGroup;
  open: boolean;
  onToggle: (id: string) => void;
  onSync: (group: PlaylistGroup) => void;
}) {
  const { t } = useTranslation();
  const Icon = open ? FolderOpen : Folder;
  return (
    <div className="border-border bg-card hover:border-foreground/20 flex w-full items-center gap-2 rounded-lg border transition-colors">
      <button
        type="button"
        onClick={() => onToggle(group.id)}
        aria-expanded={open}
        className="hover:bg-accent/40 focus-visible:ring-ring flex min-w-0 flex-1 items-center gap-4 rounded-lg p-4 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none"
      >
        <div className="bg-muted flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-md">
          {group.thumbnail ? (
            <img
              src={group.thumbnail}
              alt=""
              loading="lazy"
              decoding="async"
              className="size-full object-cover"
            />
          ) : (
            <Icon className="text-muted-foreground size-6" aria-hidden="true" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{group.title}</p>
          <p className="text-muted-foreground mt-0.5 text-xs">
            {t("library.playlistSummary", {
              count: group.items.length,
              size: formatBytes(group.totalSize),
            })}
          </p>
        </div>
        <ChevronDown
          aria-hidden="true"
          className={cn(
            "text-muted-foreground size-4 shrink-0 transition-transform",
            open && "rotate-180",
          )}
        />
      </button>
      {group.playlistId && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mr-3 shrink-0"
          onClick={() => onSync(group)}
          aria-label={t("library.syncPlaylistTitle", { title: group.title })}
          title={t("library.syncPlaylistTitle", { title: group.title })}
        >
          <RefreshCw aria-hidden="true" />
          {t("library.sync")}
        </Button>
      )}
    </div>
  );
});

const LibraryCard = memo(function LibraryCard({
  item,
  favorite,
  missing,
  onToggleFavorite,
  onDownloadAgain,
  onContextMenu,
}: {
  item: DownloadItem;
  favorite: boolean;
  missing: boolean;
  onToggleFavorite: (id: string) => void;
  onDownloadAgain: (item: DownloadItem) => void;
  onContextMenu: (
    event: React.MouseEvent<HTMLElement> | React.KeyboardEvent<HTMLElement>,
    item: DownloadItem,
  ) => void;
}) {
  const { t } = useTranslation();
  return (
    <article
      tabIndex={-1}
      onContextMenu={(event) => onContextMenu(event, item)}
      onKeyDown={(event) => {
        if (isContextMenuKey(event)) onContextMenu(event, item);
      }}
      className="border-border bg-card hover:border-foreground/20 focus-visible:ring-ring flex flex-col overflow-hidden rounded-lg border transition-colors focus-visible:ring-2 focus-visible:outline-none"
    >
      <div className="bg-muted relative aspect-video w-full overflow-hidden">
        {item.thumbnail ? (
          <img
            src={item.thumbnail}
            alt=""
            loading="lazy"
            decoding="async"
            className="size-full object-cover"
          />
        ) : (
          <div className="text-muted-foreground flex size-full items-center justify-center text-xs">
            {item.format.kind === "audio"
              ? t("common.audio")
              : t("common.video")}
          </div>
        )}
        <button
          type="button"
          onClick={() => onToggleFavorite(item.id)}
          aria-pressed={favorite}
          aria-label={
            favorite ? t("library.removeFavorite") : t("library.addFavorite")
          }
          title={
            favorite ? t("library.removeFavorite") : t("library.addFavorite")
          }
          className={cn(
            "focus-visible:ring-ring absolute top-1 left-1 flex size-11 items-center justify-center rounded-full backdrop-blur transition-colors focus-visible:ring-2 focus-visible:outline-none",
            favorite
              ? "bg-black/65 text-amber-400"
              : "bg-black/45 text-white hover:bg-black/70",
          )}
        >
          <Star
            className={cn("size-4", favorite && "fill-current")}
            aria-hidden="true"
          />
        </button>
        {missing && (
          <span className="absolute top-2 right-2 rounded bg-red-600/90 px-2 py-0.5 text-xs font-medium text-white">
            {t("library.missingBadge")}
          </span>
        )}
        {item.duration ? (
          <span className="absolute right-2 bottom-2 rounded bg-black/75 px-1.5 py-0.5 text-xs font-medium text-white tabular-nums">
            {formatDuration(item.duration)}
          </span>
        ) : null}
      </div>
      <div className="flex flex-1 flex-col gap-2 p-3">
        <h3 className="line-clamp-2 text-sm font-medium">
          {item.title ?? item.url}
        </h3>
        <p className="text-muted-foreground text-xs">
          {item.uploader ?? t("common.unknown")} · {formatBytes(item.totalSize)}
        </p>
        {item.playlistTitle && (
          <p className="text-muted-foreground truncate text-xs">
            {item.playlistTitle}
          </p>
        )}
        <div className="mt-auto flex flex-wrap gap-1 pt-1">
          {item.outputPath && !missing && (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void openFile(item.outputPath!)}
              >
                <ExternalLink aria-hidden="true" /> {t("common.open")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void revealFile(item.outputPath!)}
              >
                <FolderOpen aria-hidden="true" /> {t("common.folder")}
              </Button>
            </>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => onDownloadAgain(item)}
          >
            <RotateCcw aria-hidden="true" /> {t("library.downloadAgain")}
          </Button>
        </div>
      </div>
    </article>
  );
});

function compareItems(a: DownloadItem, b: DownloadItem, sort: LibrarySort) {
  if (sort === "name") {
    return (a.title ?? "").localeCompare(b.title ?? "");
  }
  if (sort === "size") {
    return (b.totalSize ?? 0) - (a.totalSize ?? 0);
  }
  return b.createdAt.localeCompare(a.createdAt);
}
