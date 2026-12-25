import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import {
  AlertTriangle,
  ChevronRight,
  CircleCheck,
  FlaskConical,
  FolderOpen,
  Loader2,
  X,
} from "lucide-react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/tauri";
import {
  cookieCheckMessageKey,
  cookieCheckShowsDetail,
  cookieCheckSucceeded,
} from "@/lib/cookies";
import { openFile } from "@/lib/files";
import { useSettingsStore } from "@/stores/settingsStore";
import type { CookieCheck } from "@/lib/types";
import { Field, inputClass } from "./Fields";
import { hintId } from "./fieldIds";

const COOKIE_BROWSER_ID = "settings-cookies-browser";
const COOKIE_FILE_ID = "settings-cookies-file";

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

export function CookiesSection() {
  const { t } = useTranslation();
  const settings = useSettingsStore((state) => state.settings);
  const update = useSettingsStore((state) => state.update);
  const [searchParams] = useSearchParams();
  const [helpOpen, setHelpOpen] = useState(
    () => searchParams.get("help") === "1",
  );
  const [testingCookies, setTestingCookies] = useState(false);
  const [cookieCheck, setCookieCheck] = useState<CookieCheck | null>(null);
  const cookieFileRef = useRef<HTMLInputElement>(null);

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

  return (
    <section className="border-border bg-card space-y-4 rounded-lg border p-5">
      <h2
        tabIndex={-1}
        className="text-sm font-semibold focus-visible:outline-none"
      >
        {t("settings.cookiesSection")}
      </h2>
      <div id="cookies-settings" className="scroll-mt-6 space-y-3">
        <Field
          label={t("settings.cookiesBrowser")}
          hint={t("settings.cookiesBrowserHint")}
          htmlFor={COOKIE_BROWSER_ID}
        >
          <input
            id={COOKIE_BROWSER_ID}
            aria-describedby={hintId(COOKIE_BROWSER_ID)}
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
        <Field
          label={t("settings.cookies")}
          hint={t("settings.cookiesHint")}
          htmlFor={COOKIE_FILE_ID}
        >
          <div className="flex gap-2">
            <input
              id={COOKIE_FILE_ID}
              ref={cookieFileRef}
              aria-describedby={hintId(COOKIE_FILE_ID)}
              value={settings.cookiesFile ?? ""}
              onChange={(event) => {
                update("cookiesFile", event.target.value);
                if (event.target.value.trim()) update("cookiesBrowser", "");
                setCookieCheck(null);
              }}
              placeholder="C:\\Users\\…\\cookies.txt"
              className={`${inputClass} flex-1`}
            />
            <Button
              type="button"
              variant="outline"
              onClick={() => void chooseCookies()}
            >
              <FolderOpen aria-hidden="true" /> {t("settings.browse")}
            </Button>
            {settings.cookiesFile && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => {
                  update("cookiesFile", "");
                  setCookieCheck(null);
                  cookieFileRef.current?.focus();
                }}
                aria-label={t("settings.clearCookies")}
                title={t("settings.clearCookies")}
              >
                <X aria-hidden="true" />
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
              <Loader2 className="animate-spin" aria-hidden="true" />
            ) : (
              <FlaskConical aria-hidden="true" />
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
                <CircleCheck
                  className="mt-0.5 size-4 shrink-0 text-green-700 dark:text-green-400"
                  aria-hidden="true"
                />
              ) : (
                <AlertTriangle
                  className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-400"
                  aria-hidden="true"
                />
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
                  <p className="text-muted-foreground font-mono text-xs leading-relaxed break-all">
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
          <summary className="text-muted-foreground hover:text-foreground flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-xs font-medium [&::-webkit-details-marker]:hidden">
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
                    className="min-h-11 p-0 text-xs underline underline-offset-2"
                    onClick={() => void openFile(COOKIE_EXPORT_LINKS.chrome)}
                  >
                    Chrome Web Store
                  </Button>
                  <Button
                    type="button"
                    variant="link"
                    className="min-h-11 p-0 text-xs"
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
              <FolderOpen aria-hidden="true" />{" "}
              {t("settings.cookiesHelp.choose")}
            </Button>
          </div>
        </details>
      </div>
    </section>
  );
}
