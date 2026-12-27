import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useTranslation } from "react-i18next";
import { Download, RefreshCw, RotateCw, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useUpdateStore } from "@/stores/updateStore";
import { hintId } from "./fieldIds";
import {
  shouldAnnounceUpdateProgress,
  UPDATE_PROGRESS_INTERVAL_MS,
  UPDATE_PROGRESS_STEP,
} from "./updateProgress";

/** Keeps the live status readable while the progressbar stays current. */
function UpdateDownloadProgress({ progress }: { progress: number | null }) {
  const { t } = useTranslation();
  const [announced, setAnnounced] = useState(progress);
  const announcedRef = useRef<number | null | undefined>(progress);
  const announcedAtRef = useRef(0);

  useEffect(() => {
    if (progress === announcedRef.current) return;
    const now = Date.now();
    let delay: number | null = null;
    if (
      shouldAnnounceUpdateProgress(
        announcedRef.current,
        progress,
        now - announcedAtRef.current,
      )
    ) {
      delay = 0;
    } else if (
      progress !== null &&
      typeof announcedRef.current === "number" &&
      progress > announcedRef.current &&
      progress - announcedRef.current >= UPDATE_PROGRESS_STEP &&
      progress < 100
    ) {
      const wait = Math.max(
        0,
        UPDATE_PROGRESS_INTERVAL_MS - (now - announcedAtRef.current),
      );
      delay = wait;
    }
    if (delay === null) return;
    const timer = window.setTimeout(() => {
      announcedRef.current = progress;
      announcedAtRef.current = Date.now();
      setAnnounced(progress);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [progress]);

  return (
    <div className="space-y-2">
      <p className="text-sm" role="status">
        {announced === null
          ? t("updates.downloadingUnknown")
          : t("updates.downloading", { percent: announced })}
      </p>
      <div
        role="progressbar"
        aria-label={t("updates.downloadingLabel")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress ?? undefined}
        className="bg-muted h-2 overflow-hidden rounded-full"
      >
        <div
          className="bg-primary h-full transition-[width] duration-150"
          style={{ width: `${progress ?? 0}%` }}
        />
      </div>
    </div>
  );
}

/**
 * Update controls live in Settings so the startup banner only has to point at
 * one place. The whole flow is explicit: check, download, then install.
 */
export function UpdatesSection({
  autoCheck,
  onAutoCheckChange,
}: {
  autoCheck: boolean;
  onAutoCheckChange: (value: boolean) => void;
}) {
  const { t } = useTranslation();
  const status = useUpdateStore((state) => state.status);
  const release = useUpdateStore((state) => state.release);
  const progress = useUpdateStore((state) => state.progress);
  const error = useUpdateStore((state) => state.error);
  const errorStage = useUpdateStore((state) => state.errorStage);
  const check = useUpdateStore((state) => state.check);
  const download = useUpdateStore((state) => state.download);
  const install = useUpdateStore((state) => state.install);
  const retry = useUpdateStore((state) => state.retry);
  const busy =
    status === "checking" ||
    status === "downloading" ||
    status === "installing";

  return (
    <section
      id="updates"
      className="border-border bg-card scroll-mt-6 space-y-4 rounded-lg border p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2
          tabIndex={-1}
          className="text-sm font-semibold focus-visible:outline-none"
        >
          {t("updates.title")}
        </h2>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void check()}
          disabled={busy || status === "ready"}
        >
          <RefreshCw
            className={status === "checking" ? "animate-spin" : undefined}
            aria-hidden="true"
          />
          {status === "checking" ? t("updates.checking") : t("updates.check")}
        </Button>
      </div>

      <p className="text-muted-foreground text-sm">
        {t("updates.current", { version: __APP_VERSION__ })}
      </p>

      {status === "current" && (
        <p className="text-sm" role="status">
          {t("updates.upToDate")}
        </p>
      )}

      {status === "available" && release && (
        <div className="border-border bg-muted/30 space-y-3 rounded-md border p-4">
          <div className="space-y-1">
            <p className="text-sm font-medium">
              {t("updates.available", { version: release.version })}
            </p>
            <p className="text-muted-foreground text-xs">
              {t("updates.availableHint", { current: release.currentVersion })}
            </p>
          </div>
          {release.notes && (
            <div className="bg-background/60 text-muted-foreground max-h-40 overflow-auto rounded p-3 text-xs whitespace-pre-wrap">
              {release.notes}
            </div>
          )}
          <Button type="button" size="sm" onClick={() => void download()}>
            <Download aria-hidden="true" /> {t("updates.download")}
          </Button>
        </div>
      )}

      {status === "downloading" && (
        <UpdateDownloadProgress progress={progress} />
      )}

      {status === "ready" && release && (
        <div className="border-border bg-muted/30 space-y-3 rounded-md border p-4">
          <div className="space-y-1">
            <p className="text-sm font-medium" role="status">
              {t("updates.ready", { version: release.version })}
            </p>
            <p className="text-muted-foreground text-xs">
              {t("updates.readyHint")}
            </p>
          </div>
          <Button type="button" size="sm" onClick={() => void install()}>
            <RotateCw aria-hidden="true" /> {t("updates.install")}
          </Button>
        </div>
      )}

      {status === "installing" && (
        <p className="text-sm" role="status">
          {t("updates.installing")}
        </p>
      )}

      {status === "error" && (
        <div className="space-y-2">
          <p role="alert" className="text-destructive text-sm">
            {t(
              errorStage === "download"
                ? "updates.downloadError"
                : errorStage === "install"
                  ? "updates.installError"
                  : "updates.error",
            )}
          </p>
          {error && (
            <p className="text-muted-foreground text-xs break-words">{error}</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void retry()}
            >
              {t("updates.retry")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => void invoke("open_releases_page")}
            >
              <Download aria-hidden="true" /> {t("updates.downloadManually")}
            </Button>
          </div>
        </div>
      )}

      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input
          id="settings-auto-updates"
          type="checkbox"
          checked={autoCheck}
          onChange={(event) => onAutoCheckChange(event.target.checked)}
          aria-describedby={hintId("settings-auto-updates")}
          className="size-4"
        />
        {t("updates.auto")}
      </label>
      <p
        id={hintId("settings-auto-updates")}
        className="text-muted-foreground text-xs"
      >
        {t("updates.autoHint")}
      </p>
      <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
        <ShieldCheck className="size-3.5 shrink-0" aria-hidden="true" />
        {t("updates.signedHint")}
      </p>
    </section>
  );
}
