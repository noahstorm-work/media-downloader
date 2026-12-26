import { useEffect, Suspense, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  Download,
  Library,
  ListVideo,
  Monitor,
  Moon,
  Settings,
  Sun,
} from "lucide-react";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { UpdateBanner } from "@/components/layout/UpdateBanner";
import { cn } from "@/lib/utils";
import { useDownloadStore } from "@/stores/downloadStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useUpdateStore } from "@/stores/updateStore";
import { useTheme } from "@/hooks/useTheme";
import type { Theme } from "@/stores/themeStore";

const THEME_ORDER: Theme[] = ["system", "light", "dark"];
const THEME_ICON = { system: Monitor, light: Sun, dark: Moon } as const;
const ROUTE_LABEL_KEYS: Record<string, string> = {
  "/": "nav.home",
  "/queue": "nav.queue",
  "/library": "nav.library",
  "/settings": "nav.settings",
};

/** Shown for the moment it takes a page chunk to load from disk. */
function PageSkeleton() {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      aria-busy="true"
      aria-live="polite"
      className="mx-auto max-w-6xl space-y-4 p-8"
    >
      <span className="sr-only">{t("common.loading")}</span>
      <div className="bg-muted h-7 w-44 animate-pulse rounded" />
      <div className="bg-muted h-4 w-64 animate-pulse rounded" />
      <div className="bg-muted/60 h-32 animate-pulse rounded-xl" />
      <div className="bg-muted/40 h-24 animate-pulse rounded-xl" />
    </div>
  );
}

export function AppShell() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const [themeAnnouncement, setThemeAnnouncement] = useState("");
  const previousPathRef = useRef(location.pathname);
  const startListener = useDownloadStore((state) => state.startListener);
  // Select a number, not the items array: ten progress events per second must
  // not re-render the navigation shell.
  const activeCount = useDownloadStore((state) =>
    state.items.reduce(
      (count, item) =>
        item.status === "queued" ||
        item.status === "downloading" ||
        item.status === "paused"
          ? count + 1
          : count,
      0,
    ),
  );
  const { theme, setTheme } = useTheme();
  const settingsLoaded = useSettingsStore((state) => state.loaded);
  const autoCheckUpdates = useSettingsStore(
    (state) => state.settings.autoCheckUpdates,
  );

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void startListener().then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [startListener]);

  // One quiet check per launch. It only asks GitHub for the manifest, so it
  // stays cheap even when the app is opened many times a day.
  useEffect(() => {
    if (!settingsLoaded || !autoCheckUpdates) return;
    void useUpdateStore.getState().check({ silent: true });
  }, [settingsLoaded, autoCheckUpdates]);

  const routeLabelKey = ROUTE_LABEL_KEYS[location.pathname];
  const routeAnnouncement = routeLabelKey
    ? t("nav.pageAnnounced", { page: t(routeLabelKey) })
    : "";

  // Move focus into the content after a route change unless the new page
  // already focused something inside it (autofocus, ?focus=, etc.).
  useEffect(() => {
    const pathname = location.pathname;
    if (previousPathRef.current === pathname) return;
    previousPathRef.current = pathname;
    const frame = requestAnimationFrame(() => {
      const main = document.getElementById("main-scroll");
      if (!main) return;
      const active = document.activeElement;
      if (active instanceof Node && main.contains(active)) return;
      main.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [location.pathname, t]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const target = event.target as HTMLElement | null;
      const editing =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      const routes: Record<string, string> = {
        "1": "/",
        "2": "/queue",
        "3": "/library",
        "4": "/settings",
      };
      const route = routes[event.key];
      if (route) {
        // Leave number keys alone while editing text so users can type
        // with modifiers in forms.
        if (editing) return;
        event.preventDefault();
        navigate(route);
        requestAnimationFrame(() => {
          const main = document.getElementById("main-scroll");
          if (
            main &&
            !(
              document.activeElement instanceof Node &&
              main.contains(document.activeElement)
            )
          ) {
            main.focus();
          }
        });
        return;
      }
      if (event.key.toLowerCase() === "l") {
        event.preventDefault();
        const input = document.getElementById("url-input");
        if (input instanceof HTMLInputElement) {
          input.focus();
          input.select();
        } else {
          // Home's autofocus puts focus in the URL field once it mounts.
          navigate("/");
        }
        return;
      }
      if (event.key.toLowerCase() === "f") {
        const search = document.querySelector<HTMLInputElement>(
          "[data-search-input]",
        );
        const input = search ?? document.getElementById("url-input");
        if (input instanceof HTMLInputElement) {
          event.preventDefault();
          input.focus();
          input.select();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate]);

  const navItems = [
    { to: "/", label: t("nav.home"), icon: Download },
    { to: "/queue", label: t("nav.queue"), icon: ListVideo },
    { to: "/library", label: t("nav.library"), icon: Library },
    { to: "/settings", label: t("nav.settings"), icon: Settings },
  ];

  const ThemeIcon = THEME_ICON[theme];
  const themeName = (value: Theme) =>
    t(
      `settings.${value === "system" ? "themeSystem" : value === "light" ? "themeLight" : "themeDark"}`,
    );
  const cycleTheme = () => {
    const next =
      THEME_ORDER[(THEME_ORDER.indexOf(theme) + 1) % THEME_ORDER.length];
    setTheme(next);
    useSettingsStore.getState().update("theme", next);
    void useSettingsStore.getState().save();
    setThemeAnnouncement(t("nav.themeChanged", { theme: themeName(next) }));
  };

  const themeLabel = themeName(theme);

  return (
    <div className="bg-background text-foreground flex h-screen overflow-hidden">
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {routeAnnouncement}
      </div>
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {themeAnnouncement}
      </div>
      <a
        href="#main-scroll"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById("main-scroll")?.focus();
        }}
        className="bg-primary text-primary-foreground sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50 focus:inline-flex focus:min-h-11 focus:min-w-11 focus:items-center focus:rounded-md focus:px-3 focus:py-2 focus:text-sm focus:shadow-lg"
      >
        {t("nav.skipToContent")}
      </a>
      <aside className="border-border bg-sidebar flex w-56 shrink-0 flex-col border-r">
        <div className="flex items-center gap-2 px-4 py-4 text-lg font-semibold">
          <Download className="size-5" aria-hidden="true" />
          {t("app.name")}
        </div>
        <nav
          aria-label={t("nav.primary")}
          className="flex flex-1 flex-col gap-1 px-2"
        >
          {navItems.map(({ to, label, icon: Icon }, index) => (
            <NavLink
              key={to}
              to={to}
              end={to === "/"}
              title={`${label} (${t("common.ctrl")}+${index + 1})`}
              className={({ isActive }) =>
                cn(
                  "focus-visible:ring-ring relative flex min-h-11 items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none",
                  isActive
                    ? "bg-sidebar-accent text-sidebar-accent-foreground shadow-sm"
                    : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                )
              }
            >
              {({ isActive }) => (
                <>
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="bg-sidebar-primary absolute top-1/2 left-0 h-5 w-0.5 -translate-y-1/2 rounded-r-full"
                    />
                  )}
                  <Icon className="size-4" aria-hidden="true" />
                  <span className="flex-1">{label}</span>
                  {to === "/queue" && activeCount > 0 && (
                    <span className="bg-primary text-primary-foreground rounded-full px-1.5 py-0.5 text-xs leading-none">
                      <span aria-hidden="true">{activeCount}</span>
                      <span className="sr-only">
                        {t("nav.activeDownloads", { count: activeCount })}
                      </span>
                    </span>
                  )}
                </>
              )}
            </NavLink>
          ))}
        </nav>
        <div className="border-border flex items-center justify-between border-t px-3 py-3">
          <span className="text-muted-foreground text-xs">
            v{__APP_VERSION__}
          </span>
          <button
            type="button"
            onClick={cycleTheme}
            title={themeLabel}
            aria-label={t("nav.themeButton", { theme: themeLabel })}
            className="text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:ring-ring flex size-11 items-center justify-center rounded-md transition-colors focus-visible:ring-2 focus-visible:outline-none"
          >
            <ThemeIcon className="size-4" aria-hidden="true" />
          </button>
        </div>
      </aside>
      <main
        id="main-scroll"
        tabIndex={-1}
        className="focus-visible:ring-ring flex-1 overflow-y-auto focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset"
      >
        <UpdateBanner />
        <ErrorBoundary>
          <Suspense fallback={<PageSkeleton />}>
            <Outlet />
          </Suspense>
        </ErrorBoundary>
      </main>
    </div>
  );
}
