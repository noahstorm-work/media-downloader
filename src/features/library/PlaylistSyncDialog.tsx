import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Loader2, RefreshCw, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/tauri";
import type {
  PlaylistSyncPreview,
  PlaylistSyncPreviewOutcome,
} from "@/lib/types";
import { useDownloadStore } from "@/stores/downloadStore";
import type { PlaylistGroup } from "./grouping";

type Phase = "loading" | "source" | "preview" | "error";

// Huge playlists can shift thousands of indices; keep the review usable by
// showing the first part of each list while the heading keeps the full count.
const LIST_PREVIEW_LIMIT = 50;

// After a short wait the static hint gives way to a slower-check message so
// a long yt-dlp metadata fetch never looks frozen.
const SLOW_CHECK_SECONDS = 20;

function formatElapsed(totalSeconds: number) {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function SyncLoading({ fileCount }: { fileCount: number }) {
  const { t } = useTranslation();
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    const started = Date.now();
    const timer = window.setInterval(() => {
      setSeconds(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const slow = seconds >= SLOW_CHECK_SECONDS;

  return (
    <div role="status" aria-busy="true" className="mt-4 space-y-4 py-4">
      <div
        role="progressbar"
        aria-label={t("library.syncLoadingProgress")}
        className="bg-muted relative h-2 overflow-hidden rounded-full"
      >
        <div className="bg-primary/25 absolute inset-y-0 left-0 w-1/2 rounded-full" />
        <div className="bg-primary motion-safe:animate-sync-progress absolute inset-y-0 left-0 w-1/3 rounded-full" />
      </div>
      <div className="space-y-1.5">
        <p className="text-sm font-medium">{t("library.syncLoading")}</p>
        <p className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs tabular-nums">
          {fileCount > 0 && (
            <>
              <span>{t("library.syncLoadingFiles", { count: fileCount })}</span>
              <span aria-hidden="true">·</span>
            </>
          )}
          <span role="timer" aria-live="off">
            {t("library.syncLoadingElapsed", {
              time: formatElapsed(seconds),
            })}
          </span>
        </p>
      </div>
      <div className="border-border bg-muted/40 space-y-1 rounded-md border p-3 text-xs">
        <p className={slow ? "font-medium" : "text-muted-foreground"}>
          {slow ? t("library.syncLoadingSlow") : t("library.syncLoadingHint")}
        </p>
        <p className="text-muted-foreground">
          {t("library.syncLoadingReassurance")}
        </p>
      </div>
    </div>
  );
}

export function PlaylistSyncDialog({
  group,
  onClose,
}: {
  group: PlaylistGroup;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [phase, setPhase] = useState<Phase>("loading");
  const [sourceUrl, setSourceUrl] = useState("");
  const [preview, setPreview] = useState<PlaylistSyncPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const playlistId = group.playlistId;
  const initialRequest = useRef<{
    playlistId: string;
    promise: Promise<PlaylistSyncPreviewOutcome>;
  } | null>(null);

  const loadSource = useCallback(
    async (url?: string) => {
      if (!playlistId) return;
      setPhase("loading");
      setError(null);
      try {
        const outcome = await api.previewPlaylistSync(
          playlistId,
          url?.trim() || undefined,
        );
        if (outcome.status === "needsSourceUrl") {
          const suggested = outcome.suggestedUrl ?? "";
          setSourceUrl((current) => current || suggested);
          setPhase("source");
          return;
        }
        setPreview(outcome.preview);
        setPhase("preview");
      } catch (err) {
        setError(String(err));
        setPhase("error");
      }
    },
    [playlistId],
  );

  useEffect(() => {
    if (!playlistId) return;
    let active = true;
    // Reuse one in-flight request across React StrictMode's double effect so a
    // single preview is requested and still delivers its result.
    if (initialRequest.current?.playlistId !== playlistId) {
      initialRequest.current = {
        playlistId,
        promise: api.previewPlaylistSync(playlistId),
      };
    }
    initialRequest.current.promise
      .then((outcome) => {
        if (!active) return;
        if (outcome.status === "needsSourceUrl") {
          setSourceUrl((current) => current || (outcome.suggestedUrl ?? ""));
          setPhase("source");
          return;
        }
        setPreview(outcome.preview);
        setPhase("preview");
      })
      .catch((err) => {
        if (!active) return;
        setError(String(err));
        setPhase("error");
      });
    return () => {
      active = false;
    };
  }, [playlistId]);

  // The dialog portals outside #root so the app behind it can be inert while
  // open. Capture focus before marking the root inert, then remove inert before
  // restoring focus to the trigger on close.
  useEffect(() => {
    const previous =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const root = document.getElementById("root");
    const hadInert = root?.hasAttribute("inert") ?? false;
    root?.setAttribute("inert", "");
    dialogRef.current?.focus();
    return () => {
      if (root && !hadInert) root.removeAttribute("inert");
      if (previous?.isConnected) previous.focus();
    };
  }, []);

  // Controls can disappear when the phase changes (for example Preview turns
  // into the loading state). Keep focus inside the dialog so keyboard users do
  // not fall back to the document body while the next phase arrives.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.contains(document.activeElement)) {
      dialog.focus();
    }
  }, [phase]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (!applying) onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.getClientRects().length > 0);
      if (focusable.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (!(active instanceof HTMLElement) || !dialog.contains(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
        return;
      }
      if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [applying, onClose]);

  const apply = async () => {
    if (!preview || applying) return;
    setApplying(true);
    try {
      const report = await api.applyPlaylistSync(preview.token);
      await useDownloadStore.getState().load();
      const summary = t("library.syncReport", {
        moved: report.moved,
        trashed: report.trashed,
        queued: report.queued,
      });
      const description = report.warnings.length
        ? `${summary} ${report.warnings.join(" ")}`
        : summary;
      toast.success(t("library.syncApplied", { title: report.playlistTitle }), {
        description,
      });
      setApplying(false);
      onClose();
    } catch (err) {
      setApplying(false);
      setPreview(null);
      setError(String(err));
      setPhase("error");
    }
  };

  const title =
    phase === "source"
      ? t("library.syncSourceTitle")
      : phase === "preview"
        ? t("library.syncPreviewTitle", { title: group.title })
        : t("library.syncTitle", { title: group.title });

  const totalChanges = preview
    ? preview.counts.additions +
      preview.counts.restorations +
      preview.counts.renames +
      preview.counts.removals
    : 0;

  return createPortal(
    <div
      role="region"
      aria-label={t("library.syncDialogLabel", { title: group.title })}
      className="fixed inset-0 z-50"
    >
      <div
        className="absolute inset-0 flex items-center justify-center bg-black/50 p-4"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget && !applying) onClose();
        }}
      >
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="playlist-sync-title"
          tabIndex={-1}
          className="border-border bg-background max-h-[85vh] w-full max-w-xl overflow-y-auto rounded-lg border p-5 shadow-xl focus:outline-none"
        >
          <div className="flex items-start justify-between gap-4">
            <h2
              id="playlist-sync-title"
              aria-live="polite"
              className="text-lg font-semibold"
            >
              {title}
            </h2>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={onClose}
              disabled={applying}
              aria-label={t("library.syncClose")}
              title={t("library.syncClose")}
              className="-mt-2 -mr-2 shrink-0"
            >
              <X aria-hidden="true" />
            </Button>
          </div>

          {phase === "loading" && (
            <SyncLoading fileCount={group.items.length} />
          )}

          {phase === "source" && (
            <form
              className="mt-4 space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                if (sourceUrl.trim()) void loadSource(sourceUrl);
              }}
            >
              <p className="text-muted-foreground text-sm">
                {t("library.syncSourceHint")}
              </p>
              <label className="block space-y-1.5 text-sm font-medium">
                {t("library.syncSourceLabel")}
                <input
                  type="url"
                  required
                  autoFocus
                  value={sourceUrl}
                  onChange={(event) => setSourceUrl(event.target.value)}
                  placeholder={t("library.syncSourcePlaceholder")}
                  className="border-input bg-background focus-visible:ring-ring mt-1.5 h-11 w-full rounded-md border px-3 text-sm font-normal shadow-sm focus-visible:ring-2 focus-visible:outline-none"
                />
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={onClose}>
                  {t("library.syncCancel")}
                </Button>
                <Button type="submit" disabled={!sourceUrl.trim()}>
                  <RefreshCw aria-hidden="true" />
                  {t("library.syncPreviewAction")}
                </Button>
              </div>
            </form>
          )}

          {phase === "error" && (
            <div className="mt-4 space-y-4">
              <p
                role="alert"
                className="rounded-md border border-red-500/40 bg-red-500/10 p-3 text-sm"
              >
                {error
                  ? t("library.syncFailedDetail", { detail: error })
                  : t("library.syncFailed")}
              </p>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={onClose}>
                  {t("library.syncClose")}
                </Button>
                <Button
                  type="button"
                  onClick={() => void loadSource(sourceUrl || undefined)}
                >
                  {t("library.syncAgain")}
                </Button>
              </div>
            </div>
          )}

          {phase === "preview" && preview && (
            <div className="mt-4 space-y-4">
              {preview.upToDate ? (
                <p role="status" className="text-sm">
                  {t("library.syncUpToDate")}
                </p>
              ) : (
                <>
                  <p className="text-muted-foreground text-sm">
                    {t("library.syncSummary", { count: totalChanges })}
                  </p>
                  <div className="space-y-4">
                    {preview.profiles
                      .filter(
                        (profile) =>
                          profile.additions.length +
                            profile.restorations.length +
                            profile.renames.length +
                            profile.removals.length >
                          0,
                      )
                      .map((profile) => (
                        <section
                          key={profile.mediaKind}
                          className="border-border space-y-3 rounded-md border p-3"
                        >
                          <h3 className="text-sm font-semibold">
                            {profile.mediaKind === "audio"
                              ? t("library.syncAudio")
                              : t("library.syncVideo")}
                          </h3>
                          {profile.additions.length > 0 && (
                            <div>
                              <h4 className="text-xs font-medium">
                                {t("library.syncAdditions", {
                                  count: profile.additions.length,
                                })}
                              </h4>
                              <ul className="mt-1 space-y-0.5 text-sm">
                                {profile.additions
                                  .slice(0, LIST_PREVIEW_LIMIT)
                                  .map((item) => (
                                    <li
                                      key={item.itemId}
                                      className="break-words"
                                    >
                                      {item.title}
                                    </li>
                                  ))}
                              </ul>
                              {profile.additions.length >
                                LIST_PREVIEW_LIMIT && (
                                <p className="text-muted-foreground mt-1 text-xs">
                                  {t("library.syncMore", {
                                    count:
                                      profile.additions.length -
                                      LIST_PREVIEW_LIMIT,
                                  })}
                                </p>
                              )}
                            </div>
                          )}
                          {profile.restorations.length > 0 && (
                            <div>
                              <h4 className="text-xs font-medium">
                                {t("library.syncRestorations", {
                                  count: profile.restorations.length,
                                })}
                              </h4>
                              <ul className="mt-1 space-y-0.5 text-sm">
                                {profile.restorations
                                  .slice(0, LIST_PREVIEW_LIMIT)
                                  .map((item) => (
                                    <li
                                      key={item.itemId}
                                      className="break-words"
                                    >
                                      {item.title}
                                    </li>
                                  ))}
                              </ul>
                              {profile.restorations.length >
                                LIST_PREVIEW_LIMIT && (
                                <p className="text-muted-foreground mt-1 text-xs">
                                  {t("library.syncMore", {
                                    count:
                                      profile.restorations.length -
                                      LIST_PREVIEW_LIMIT,
                                  })}
                                </p>
                              )}
                            </div>
                          )}
                          {profile.renames.length > 0 && (
                            <div>
                              <h4 className="text-xs font-medium">
                                {t("library.syncRenames", {
                                  count: profile.renames.length,
                                })}
                              </h4>
                              <ul className="mt-1 space-y-1.5 text-sm">
                                {profile.renames
                                  .slice(0, LIST_PREVIEW_LIMIT)
                                  .map((rename) => (
                                    <li key={rename.downloadId}>
                                      <p className="font-medium break-words">
                                        {rename.title}
                                      </p>
                                      <p className="text-muted-foreground text-xs break-all">
                                        {rename.from} → {rename.to}
                                      </p>
                                    </li>
                                  ))}
                              </ul>
                              {profile.renames.length > LIST_PREVIEW_LIMIT && (
                                <p className="text-muted-foreground mt-1 text-xs">
                                  {t("library.syncMore", {
                                    count:
                                      profile.renames.length -
                                      LIST_PREVIEW_LIMIT,
                                  })}
                                </p>
                              )}
                            </div>
                          )}
                          {profile.removals.length > 0 && (
                            <div>
                              <h4 className="text-xs font-medium">
                                {t("library.syncRemovals", {
                                  count: profile.removals.length,
                                })}
                              </h4>
                              <ul className="mt-1 space-y-1.5 text-sm">
                                {profile.removals
                                  .slice(0, LIST_PREVIEW_LIMIT)
                                  .map((removal) => (
                                    <li key={removal.downloadId}>
                                      <p className="flex items-center gap-1.5 font-medium break-words">
                                        <Trash2
                                          className="text-muted-foreground size-3.5 shrink-0"
                                          aria-hidden="true"
                                        />
                                        {removal.title}
                                      </p>
                                      {removal.path && (
                                        <p className="text-muted-foreground text-xs break-all">
                                          {removal.path}
                                        </p>
                                      )}
                                      {!removal.fileExists && (
                                        <p className="text-muted-foreground text-xs">
                                          {t("library.syncAlreadyMissing")}
                                        </p>
                                      )}
                                    </li>
                                  ))}
                              </ul>
                              {profile.removals.length > LIST_PREVIEW_LIMIT && (
                                <p className="text-muted-foreground mt-1 text-xs">
                                  {t("library.syncMore", {
                                    count:
                                      profile.removals.length -
                                      LIST_PREVIEW_LIMIT,
                                  })}
                                </p>
                              )}
                            </div>
                          )}
                        </section>
                      ))}
                  </div>
                  {preview.counts.removals > 0 && (
                    <p className="text-muted-foreground text-xs">
                      {t("library.syncTrashHint")}
                    </p>
                  )}
                </>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={onClose}
                  disabled={applying}
                >
                  {t("library.syncClose")}
                </Button>
                {!preview.upToDate && (
                  <Button
                    type="button"
                    onClick={() => void apply()}
                    disabled={applying}
                  >
                    {applying && (
                      <Loader2
                        className="size-4 animate-spin"
                        aria-hidden="true"
                      />
                    )}
                    {applying
                      ? t("library.syncApplying")
                      : t("library.syncApply")}
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
