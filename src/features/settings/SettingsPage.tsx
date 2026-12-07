import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import {
  AlertTriangle,
  ArrowUpCircle,
  ChevronRight,
  CircleCheck,
  ClipboardCopy,
  Download,
  ExternalLink,
  FlaskConical,
  FolderOpen,
  Loader2,
  RefreshCw,
  Save,
  X,
} from "lucide-react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Button } from "@/components/ui/button";
import { api, onEngineInstallProgress } from "@/lib/tauri";
import {
  cookieCheckMessageKey,
  cookieCheckShowsDetail,
  cookieCheckSucceeded,
} from "@/lib/cookies";
import i18n from "@/lib/i18n";
import { useTheme } from "@/hooks/useTheme";
import { copyText } from "@/lib/clipboard";
import { openFile } from "@/lib/files";
import {
  DEFAULT_FILENAME_PATTERN,
  DEFAULT_PLAYLIST_FILENAME_PATTERN,
  previewPath,
} from "@/lib/paths";
import { useSettingsStore } from "@/stores/settingsStore";
import type { Theme } from "@/stores/themeStore";
import type {
  CookieCheck,
  EngineInstallProgress,
  EngineStatus,
} from "@/lib/types";
import { UpdatesSection } from "./UpdatesSection";

const COOKIE_BROWSERS = [
  { value: "chrome", label: "Chrome" },
  { value: "edge", label: "Edge" },
  { value: "firefox", label: "Firefox" },
  { value: "brave", label: "Brave" },
  { value: "chromium", label: "Chromium" },
  { value: "vivaldi", label: "Vivaldi" },
  { value: "opera", label: "Opera" },
  { value: "safari", label: "Safari" },
];

const COOKIE_EXPORT_LINKS = {
  chrome:
    "https://chromewebstore.google.com/detail/get-cookiestxt-locally/cclelndahbckbenkjhflpdbgdldlbecc",
  firefox: "https://addons.mozilla.org/firefox/addon/get-cookies-txt-locally/",
};

const LANGUAGES = [
  { code: "en", label: "English" },
  { code: "system", label: "settings.languageSystem" },
];

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1 text-sm font-medium">
      <span className="text-muted-foreground">{label}</span>
      {children}
      {hint && <span className="text-muted-foreground text-xs">{hint}</span>}
    </label>
  );
}

const inputClass =
  "h-9 rounded-md border border-input bg-background px-3 text-sm shadow-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none";

export function SettingsPage() {
  const { t } = useTranslation();
  const settings = useSettingsStore((state) => state.settings);
  const dirty = useSettingsStore((state) => state.dirty);
  const loaded = useSettingsStore((state) => state.loaded);
  const load = useSettingsStore((state) => state.load);
  const update = useSettingsStore((state) => state.update);
  const save = useSettingsStore((state) => state.save);
  const [engine, setEngine] = useState<EngineStatus | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [updateOutput, setUpdateOutput] = useState("");
  const [installingFfmpeg, setInstallingFfmpeg] = useState(false);
  const [installProgress, setInstallProgress] =
    useState<EngineInstallProgress | null>(null);
  const [collectingDiagnostics, setCollectingDiagnostics] = useState(false);
  const [diagnosticsReport, setDiagnosticsReport] = useState("");
  const { theme, setTheme } = useTheme();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const [helpOpen, setHelpOpen] = useState(
    () => searchParams.get("help") === "1",
  );
  const [testingCookies, setTestingCookies] = useState(false);
  const [cookieCheck, setCookieCheck] = useState<CookieCheck | null>(null);

  const loadEngine = async () => {
    setRefreshing(true);
    try {
      setEngine(await api.engineStatus());
    } catch {
      toast.error(t("settings.toasts.engineFailed"));
    } finally {
      setRefreshing(false);
    }
  };

  const updateEngine = async () => {
    setUpdating(true);
    try {
      const result = await api.updateYtDlp();
      setUpdateOutput(result.message);
      if (result.version) {
        setEngine((current) =>
          current ? { ...current, ytDlpVersion: result.version } : current,
        );
      }
      toast.success(t("settings.toasts.engineUpdated"), {
        description: result.version ? `yt-dlp ${result.version}` : undefined,
      });
    } catch (error) {
      const message = String(error);
      setUpdateOutput(message);
      toast.error(t("settings.toasts.engineUpdateFailed"), {
        description: message,
      });
    } finally {
      setUpdating(false);
    }
  };

  const installFfmpeg = async () => {
    setInstallingFfmpeg(true);
    setInstallProgress(null);
    try {
      const status = await api.installFfmpeg(Boolean(engine?.ffmpeg));
      setEngine(status);
      toast.success(t("settings.toasts.ffmpegInstalled"), {
        description: status.ffmpegVersion,
      });
    } catch (error) {
      toast.error(t("settings.toasts.ffmpegInstallFailed"), {
        description: String(error),
      });
    } finally {
      setInstallingFfmpeg(false);
      setInstallProgress(null);
    }
  };

  const copyDiagnostics = async () => {
    setCollectingDiagnostics(true);
    try {
      const report = await api.diagnostics();
      setDiagnosticsReport(report);
      await copyText(report);
      toast.success(t("settings.toasts.diagnosticsCopied"));
    } catch {
      toast.error(t("settings.toasts.diagnosticsFailed"));
    } finally {
      setCollectingDiagnostics(false);
    }
  };

  useEffect(() => {
    void load();
    void api
      .engineStatus()
      .then(setEngine)
      .catch(() => toast.error(t("settings.toasts.engineFailed")));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void onEngineInstallProgress(setInstallProgress).then((stop) => {
      unlisten = stop;
    });
    return () => unlisten?.();
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        event.key.toLowerCase() === "s"
      ) {
        event.preventDefault();
        void save();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [save]);

  // The update banner links here with #updates.
  useEffect(() => {
    if (!loaded || location.hash !== "#updates") return;
    document.getElementById("updates")?.scrollIntoView({ block: "center" });
  }, [loaded, location.hash]);

  // The Download Doctor links here with ?focus=cookies; wait for the form so
  // there is something to scroll to.
  useEffect(() => {
    if (!loaded || searchParams.get("focus") !== "cookies") return;
    const target = document.getElementById("cookies-settings");
    target?.scrollIntoView({ block: "center" });
    target?.querySelector<HTMLInputElement>("input")?.focus();
  }, [loaded, searchParams]);

  // The store keeps the values shared with the rest of the app; wait until the
  // saved preferences have arrived before rendering the form.
  if (!loaded) {
    return (
      <div className="mx-auto max-w-3xl p-8">
        <p className="text-muted-foreground text-sm">{t("common.loading")}</p>
      </div>
    );
  }

  const openFolder = async () => {
    if (!settings.downloadDir) {
      toast.error(t("settings.toasts.chooseFolder"));
      return;
    }
    await openFile(settings.downloadDir);
  };

  const chooseFolder = async () => {
    try {
      const selected = await openDialog({
        directory: true,
        multiple: false,
        defaultPath: settings.downloadDir || undefined,
      });
      if (typeof selected === "string") update("downloadDir", selected);
    } catch (error) {
      toast.error(t("settings.toasts.folderFailed"), {
        description: String(error),
      });
    }
  };

  const chooseCookies = async () => {
    try {
      const selected = await openDialog({
        multiple: false,
        filters: [{ name: "cookies.txt", extensions: ["txt"] }],
        defaultPath: settings.cookiesFile || settings.downloadDir || undefined,
      });
      if (typeof selected === "string") {
        update("cookiesFile", selected);
        // Picking a file is an explicit choice of source, so stop also
        // reading from a browser profile.
        update("cookiesBrowser", "");
        setCookieCheck(null);
      }
    } catch (error) {
      toast.error(t("settings.toasts.cookiesFailed"), {
        description: String(error),
      });
    }
  };

  const testCookies = async () => {
    const file = settings.cookiesFile?.trim() ?? "";
    const browser = settings.cookiesBrowser?.trim() ?? "";
    if (!file && !browser) {
      toast.error(t("settings.cookiesTest.results.none"));
      return;
    }
    setTestingCookies(true);
    setCookieCheck(null);
    try {
      setCookieCheck(await api.testCookieSource(file || null, browser || null));
    } catch (error) {
      setCookieCheck({
        status: "failed",
        source: file ? "file" : "browser",
        detail: String(error),
      });
    } finally {
      setTestingCookies(false);
    }
  };

  const resetLayout = () => {
    update("filenamePattern", DEFAULT_FILENAME_PATTERN);
    update("playlistFilenamePattern", DEFAULT_PLAYLIST_FILENAME_PATTERN);
    toast.success(t("settings.toasts.layoutReset"));
  };

  const changeTheme = (next: Theme) => {
    setTheme(next);
    update("theme", next);
  };

  const changeLanguage = (code: string) => {
    update("language", code);
    const resolved = code === "system" ? undefined : code;
    void i18n.changeLanguage(resolved);
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-8 pb-24">
      <header>
        <h1 className="text-2xl font-semibold">{t("settings.title")}</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          {t("settings.subtitle")}
        </p>
      </header>

      <section className="border-border bg-card space-y-4 rounded-lg border p-5">
        <h2 className="text-sm font-semibold">{t("settings.downloads")}</h2>
        <Field label={t("settings.downloadFolder")}>
          <div className="flex gap-2">
            <input
              value={settings.downloadDir}
              onChange={(event) => update("downloadDir", event.target.value)}
              placeholder="C:\\Users\\...\\Downloads"
              className={`${inputClass} flex-1`}
            />
            <Button
              type="button"
              variant="outline"
              onClick={() => void chooseFolder()}
            >
              <FolderOpen /> {t("settings.browse")}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={() => void openFolder()}
              aria-label={t("settings.openFolder")}
              title={t("settings.openFolder")}
            >
              <ExternalLink />
            </Button>
          </div>
        </Field>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            label={t("settings.singlePattern")}
            hint={t("settings.singlePatternHint")}
          >
            <input
              value={settings.filenamePattern}
              onChange={(event) =>
                update("filenamePattern", event.target.value)
              }
              className={inputClass}
            />
          </Field>
          <Field
            label={t("settings.playlistPattern")}
            hint={t("settings.playlistPatternHint")}
          >
            <input
              value={settings.playlistFilenamePattern}
              onChange={(event) =>
                update("playlistFilenamePattern", event.target.value)
              }
              className={inputClass}
            />
          </Field>
        </div>
        <div className="border-border bg-muted/40 space-y-2 rounded-md border p-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground font-medium">
              {t("settings.preview")}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={resetLayout}
            >
              {t("settings.resetLayout")}
            </Button>
          </div>
          <PreviewRow
            label={t("settings.previewSingle")}
            path={previewPath(
              settings.downloadDir,
              settings.filenamePattern,
              false,
              "mp4",
            )}
          />
          <PreviewRow
            label={t("settings.previewPlaylist")}
            path={previewPath(
              settings.downloadDir,
              settings.playlistFilenamePattern,
              true,
              "mp4",
            )}
          />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={t("settings.concurrency")}>
            <input
              type="number"
              min={1}
              max={8}
              value={settings.concurrency}
              onChange={(event) =>
                update("concurrency", Number(event.target.value) || 1)
              }
              className={inputClass}
            />
          </Field>
          <Field
            label={t("settings.bandwidth")}
            hint={t("settings.bandwidthHint")}
          >
            <input
              value={settings.bandwidthLimit ?? ""}
              onChange={(event) => update("bandwidthLimit", event.target.value)}
              placeholder="4M"
              className={inputClass}
            />
          </Field>
        </div>
        <Field label={t("settings.proxy")} hint={t("settings.proxyHint")}>
          <input
            value={settings.proxy ?? ""}
            onChange={(event) => update("proxy", event.target.value)}
            placeholder="socks5://127.0.0.1:1080"
            className={inputClass}
          />
        </Field>
        <div className="space-y-1">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={settings.resumeOnLaunch}
              onChange={(event) =>
                update("resumeOnLaunch", event.target.checked)
              }
              className="size-4"
            />
            {t("settings.resumeOnLaunch")}
          </label>
          <p className="text-muted-foreground text-xs">
            {t("settings.resumeOnLaunchHint")}
          </p>
        </div>
        <div id="cookies-settings" className="scroll-mt-6 space-y-3">
          <Field
            label={t("settings.cookiesBrowser")}
            hint={t("settings.cookiesBrowserHint")}
          >
            <input
              list="cookie-browsers"
              value={settings.cookiesBrowser ?? ""}
              onChange={(event) => {
                update("cookiesBrowser", event.target.value);
                // One source at a time keeps "which cookies am I sending?"
                // answerable without reading the engine's precedence rules.
                if (event.target.value.trim()) update("cookiesFile", "");
                setCookieCheck(null);
              }}
              placeholder="chrome"
              className={inputClass}
            />
            <datalist id="cookie-browsers">
              {COOKIE_BROWSERS.map((browser) => (
                <option key={browser.value} value={browser.value}>
                  {browser.label}
                </option>
              ))}
            </datalist>
          </Field>
          <Field label={t("settings.cookies")} hint={t("settings.cookiesHint")}>
            <div className="flex gap-2">
              <input
                value={settings.cookiesFile ?? ""}
                onChange={(event) => {
                  update("cookiesFile", event.target.value);
                  if (event.target.value.trim()) update("cookiesBrowser", "");
                  setCookieCheck(null);
                }}
                placeholder="C:\\Users\\...\\cookies.txt"
                className={`${inputClass} flex-1`}
              />
              <Button
                type="button"
                variant="outline"
                onClick={() => void chooseCookies()}
              >
                <FolderOpen /> {t("settings.browse")}
              </Button>
              {settings.cookiesFile && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => {
                    update("cookiesFile", "");
                    setCookieCheck(null);
                  }}
                  aria-label={t("settings.clearCookies")}
                  title={t("settings.clearCookies")}
                >
                  <X />
                </Button>
              )}
            </div>
          </Field>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void testCookies()}
              disabled={
                testingCookies ||
                (!settings.cookiesFile?.trim() &&
                  !settings.cookiesBrowser?.trim())
              }
            >
              {testingCookies ? (
                <Loader2 className="animate-spin" />
              ) : (
                <FlaskConical />
              )}
              {testingCookies
                ? t("settings.cookiesTest.testing")
                : t("settings.cookiesTest.test")}
            </Button>
            <span className="text-muted-foreground text-xs">
              {t("settings.cookiesTest.hint")}
            </span>
          </div>
          {cookieCheck && (
            <div
              role="status"
              aria-live="polite"
              className={`rounded-md border p-3 text-xs ${
                cookieCheckSucceeded(cookieCheck)
                  ? "border-green-500/40 bg-green-500/10"
                  : "border-amber-500/40 bg-amber-500/10"
              }`}
            >
              <div className="flex items-start gap-2">
                {cookieCheckSucceeded(cookieCheck) ? (
                  <CircleCheck className="mt-0.5 size-4 shrink-0 text-green-700 dark:text-green-400" />
                ) : (
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-400" />
                )}
                <div className="space-y-1">
                  <p className="leading-relaxed">
                    {t(cookieCheckMessageKey(cookieCheck), {
                      browser:
                        settings.cookiesBrowser?.trim() ||
                        t("settings.cookiesTest.thatBrowser"),
                      n: cookieCheck.cookieCount ?? 0,
                      detail: cookieCheck.detail ?? "",
                    })}
                  </p>
                  {cookieCheckShowsDetail(cookieCheck) && (
                    <p className="text-muted-foreground font-mono text-[11px] leading-relaxed break-all">
                      {cookieCheck.detail}
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}
          <p className="text-muted-foreground text-xs">
            {t("settings.cookiesWarning")}
          </p>
          <details
            open={helpOpen}
            onToggle={(event) => setHelpOpen(event.currentTarget.open)}
            className="border-border bg-muted/40 group rounded-md border p-3"
          >
            <summary className="text-muted-foreground hover:text-foreground flex cursor-pointer list-none items-center gap-1.5 text-xs font-medium [&::-webkit-details-marker]:hidden">
              <ChevronRight
                aria-hidden="true"
                className="size-3.5 transition-transform group-open:rotate-90"
              />
              {t("settings.cookiesHelp.summary")}
            </summary>
            <div className="mt-3 space-y-3 text-xs">
              <p className="text-muted-foreground leading-relaxed">
                {t("settings.cookiesHelp.intro")}
              </p>
              <ol className="list-decimal space-y-2 pl-4 leading-relaxed">
                <li>
                  <span>{t("settings.cookiesHelp.stepInstall")}</span>
                  <span className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                    <Button
                      type="button"
                      variant="link"
                      className="h-auto p-0 text-xs underline underline-offset-2"
                      onClick={() => void openFile(COOKIE_EXPORT_LINKS.chrome)}
                    >
                      Chrome Web Store
                    </Button>
                    <Button
                      type="button"
                      variant="link"
                      className="h-auto p-0 text-xs"
                      onClick={() => void openFile(COOKIE_EXPORT_LINKS.firefox)}
                    >
                      Firefox Add-ons
                    </Button>
                  </span>
                  <span className="text-muted-foreground block">
                    {t("settings.cookiesHelp.chromiumNote")}
                  </span>
                </li>
                <li>{t("settings.cookiesHelp.stepSignIn")}</li>
                <li>{t("settings.cookiesHelp.stepExport")}</li>
                <li>{t("settings.cookiesHelp.stepPick")}</li>
              </ol>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void chooseCookies()}
              >
                <FolderOpen /> {t("settings.cookiesHelp.choose")}
              </Button>
            </div>
          </details>
        </div>
      </section>

      <section className="border-border bg-card space-y-4 rounded-lg border p-5">
        <h2 className="text-sm font-semibold">{t("settings.playlists")}</h2>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={settings.playlistIndexPrefix}
            onChange={(event) =>
              update("playlistIndexPrefix", event.target.checked)
            }
            className="size-4"
          />
          {t("settings.indexPrefix")}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={settings.createM3u8}
            onChange={(event) => update("createM3u8", event.target.checked)}
            className="size-4"
          />
          {t("settings.m3u8")}
        </label>
        <p className="text-muted-foreground text-xs">
          {t("settings.m3u8Hint")}
        </p>
      </section>

      <section className="border-border bg-card space-y-4 rounded-lg border p-5">
        <h2 className="text-sm font-semibold">{t("settings.appearance")}</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={t("settings.theme")}>
            <select
              value={theme}
              onChange={(event) => changeTheme(event.target.value as Theme)}
              className={inputClass}
            >
              <option value="system">{t("settings.themeSystem")}</option>
              <option value="light">{t("settings.themeLight")}</option>
              <option value="dark">{t("settings.themeDark")}</option>
            </select>
          </Field>
          <Field label={t("settings.language")}>
            <select
              value={settings.language}
              onChange={(event) => changeLanguage(event.target.value)}
              className={inputClass}
            >
              {LANGUAGES.map((language) => (
                <option key={language.code} value={language.code}>
                  {language.code === "system"
                    ? t(language.label)
                    : language.label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={settings.closeToTray}
            onChange={(event) => update("closeToTray", event.target.checked)}
            className="size-4"
          />
          {t("settings.closeToTray")}
        </label>
        <p className="text-muted-foreground text-xs">
          {t("settings.closeToTrayHint")}
        </p>
      </section>

      <section className="border-border bg-card space-y-4 rounded-lg border p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold">{t("settings.engine")}</h2>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void loadEngine()}
              disabled={refreshing || updating}
            >
              <RefreshCw className={refreshing ? "animate-spin" : undefined} />
              {t("common.refresh")}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void updateEngine()}
              disabled={updating || refreshing || installingFfmpeg}
            >
              <ArrowUpCircle
                className={updating ? "animate-pulse" : undefined}
              />
              {updating
                ? t("settings.updatingEngine")
                : t("settings.updateEngine")}
            </Button>
            <Button
              type="button"
              variant={engine?.ffmpeg ? "outline" : "default"}
              size="sm"
              onClick={() => void installFfmpeg()}
              disabled={installingFfmpeg || updating || refreshing}
            >
              <Download
                className={installingFfmpeg ? "animate-bounce" : undefined}
              />
              {installingFfmpeg
                ? t("settings.installingFfmpeg")
                : engine?.ffmpeg
                  ? t("settings.updateFfmpeg")
                  : t("settings.installFfmpeg")}
            </Button>
          </div>
        </div>
        <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-3">
          <EngineRow
            label="yt-dlp"
            path={engine?.ytDlp}
            version={engine?.ytDlpVersion}
            fallback={t("settings.found")}
          />
          <EngineRow
            label="ffmpeg"
            path={engine?.ffmpeg}
            version={engine?.ffmpegVersion}
            fallback={t("settings.found")}
          />
          <EngineRow
            label={`${t("settings.jsRuntime")}${
              engine?.jsRuntimeName ? ` (${engine.jsRuntimeName})` : ""
            }`}
            path={engine?.jsRuntime}
            version={engine?.jsRuntimeVersion}
            fallback={t("settings.found")}
          />
        </dl>
        {installingFfmpeg && installProgress && (
          <p className="text-muted-foreground text-xs">
            {t("settings.ffmpegDownloading", {
              engine: installProgress.engine,
              percent: installProgress.total
                ? Math.round(
                    (installProgress.downloaded / installProgress.total) * 100,
                  )
                : 0,
            })}
          </p>
        )}
        {updateOutput && (
          <pre className="border-border bg-muted/40 text-muted-foreground max-h-40 overflow-auto rounded-md border p-3 text-xs whitespace-pre-wrap">
            {updateOutput}
          </pre>
        )}
        <p className="text-muted-foreground text-xs">
          {t("settings.engineHint")}
        </p>
        <p className="text-muted-foreground text-xs">
          {t("settings.ffmpegHint")}
        </p>
        <p className="text-muted-foreground text-xs">
          {t("settings.engineUpdateHint")}
        </p>
      </section>

      <section className="border-border bg-card space-y-4 rounded-lg border p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold">
            {t("settings.troubleshooting")}
          </h2>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void copyDiagnostics()}
            disabled={collectingDiagnostics}
          >
            <ClipboardCopy
              className={collectingDiagnostics ? "animate-pulse" : undefined}
            />
            {collectingDiagnostics
              ? t("settings.collectingDiagnostics")
              : t("settings.copyDiagnostics")}
          </Button>
        </div>
        <p className="text-muted-foreground text-xs">
          {t("settings.diagnosticsHint")}
        </p>
        {diagnosticsReport && (
          <pre
            aria-label={t("settings.diagnosticsPreview")}
            className="border-border bg-muted/40 text-muted-foreground max-h-60 overflow-auto rounded-md border p-3 text-xs whitespace-pre-wrap"
          >
            {diagnosticsReport}
          </pre>
        )}
      </section>

      <UpdatesSection
        autoCheck={settings.autoCheckUpdates}
        onAutoCheckChange={(value) => update("autoCheckUpdates", value)}
      />

      {!dirty && (
        <div className="flex justify-end">
          <Button onClick={() => void save()}>
            <Save /> {t("settings.save")}
          </Button>
        </div>
      )}

      {dirty && (
        <div className="border-border bg-background/95 fixed right-0 bottom-0 left-56 z-20 border-t backdrop-blur">
          <div className="mx-auto flex max-w-3xl items-center justify-between gap-4 px-8 py-3">
            <div>
              <p className="text-sm font-medium">{t("settings.unsaved")}</p>
              <p className="text-muted-foreground text-xs">
                {t("settings.saveHint", { ctrl: t("common.ctrl") })}
              </p>
            </div>
            <Button onClick={() => void save()}>
              <Save /> {t("settings.save")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function PreviewRow({ label, path }: { label: string; path: string }) {
  return (
    <div className="space-y-0.5">
      <span className="text-muted-foreground">{label}</span>
      <code className="block break-all">{path}</code>
    </div>
  );
}

function EngineRow({
  label,
  path,
  version,
  fallback,
}: {
  label: string;
  path?: string;
  version?: string;
  fallback: string;
}) {
  const { t } = useTranslation();
  const found = Boolean(path);
  return (
    <div className="border-border rounded-md border p-3">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="mt-1 text-sm font-medium">
        {found ? (version ?? fallback) : t("settings.notFound")}
      </dd>
      <dd className="text-muted-foreground truncate text-xs">{path ?? "-"}</dd>
    </div>
  );
}
