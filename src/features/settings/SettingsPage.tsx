import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { Save } from "lucide-react";
import { confirm } from "@tauri-apps/plugin-dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useDownloadStore } from "@/stores/downloadStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { AppearanceSection } from "./AppearanceSection";
import { CookiesSection } from "./CookiesSection";
import { DownloadsSection } from "./DownloadsSection";
import { EngineSection } from "./EngineSection";
import { NotificationsSection } from "./NotificationsSection";
import { PlaylistsSection } from "./PlaylistsSection";
import { TroubleshootingSection } from "./TroubleshootingSection";
import { UpdatesSection } from "./UpdatesSection";

/** Section anchors, in the order they appear on the page. */
const SECTIONS = [
  { id: "settings-downloads", label: "settings.navDownloads" },
  { id: "settings-cookies", label: "settings.navCookies" },
  { id: "settings-playlists", label: "settings.navPlaylists" },
  { id: "settings-notifications", label: "settings.navNotifications" },
  { id: "settings-appearance", label: "settings.navAppearance" },
  { id: "settings-engine", label: "settings.navEngine" },
  { id: "settings-troubleshooting", label: "settings.navTroubleshooting" },
  { id: "settings-updates", label: "settings.navUpdates" },
] as const;

export function SettingsPage() {
  const { t } = useTranslation();
  const dirty = useSettingsStore((state) => state.dirty);
  const loaded = useSettingsStore((state) => state.loaded);
  const load = useSettingsStore((state) => state.load);
  const update = useSettingsStore((state) => state.update);
  const save = useSettingsStore((state) => state.save);
  const autoCheckUpdates = useSettingsStore(
    (state) => state.settings.autoCheckUpdates,
  );
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [activeSection, setActiveSection] = useState<string>(SECTIONS[0].id);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const wasDirtyRef = useRef(dirty);
  const saveSettings = useCallback(async () => {
    const failed = useDownloadStore
      .getState()
      .items.filter((item) => item.status === "failed").length;
    return save(
      failed > 0
        ? {
            action: {
              label: t("settings.toasts.reviewFailed", { count: failed }),
              onClick: () => navigate("/queue?status=failed"),
            },
          }
        : undefined,
    );
  }, [navigate, save, t]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        event.key.toLowerCase() === "s"
      ) {
        event.preventDefault();
        void saveSettings();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [saveSettings]);

  // The update banner links here with #updates; the section nav links with the
  // other anchors. Scroll and move focus to the section heading once the form
  // exists, so Tab continues into that section instead of its top.
  useEffect(() => {
    if (!loaded) return;
    const id = location.hash.replace(/^#/, "");
    if (!id) return;
    document.getElementById(id)?.scrollIntoView({ block: "start" });
    document.getElementById(id)?.querySelector<HTMLElement>("h2")?.focus();
  }, [loaded, location.hash]);

  // The Download Doctor links here with ?focus=cookies|proxy|engine; wait for
  // the form so there is something to scroll to and focus.
  useEffect(() => {
    if (!loaded) return;
    const focus = searchParams.get("focus");
    if (focus === "cookies") {
      const target = document.getElementById("cookies-settings");
      target?.scrollIntoView({ block: "center" });
      target?.querySelector<HTMLInputElement>("input")?.focus();
    } else if (focus === "proxy") {
      const proxy = document.getElementById("settings-proxy");
      proxy?.scrollIntoView({ block: "center" });
      if (proxy instanceof HTMLInputElement) proxy.focus();
    } else if (focus === "engine") {
      const section = document.getElementById("settings-engine");
      section?.scrollIntoView({ block: "start" });
      section?.querySelector<HTMLElement>("h2")?.focus();
    }
  }, [loaded, searchParams]);

  // Saving removes the focused Save button from the unsaved bar. When that
  // leaves focus on the document body, land on the page heading instead.
  useEffect(() => {
    const wasDirty = wasDirtyRef.current;
    wasDirtyRef.current = dirty;
    if (!wasDirty || dirty) return;
    const active = document.activeElement;
    if (!active || active === document.body) headingRef.current?.focus();
  }, [dirty]);

  // Highlight the section nearest the top of the list while scrolling.
  useEffect(() => {
    if (!loaded) return;
    const scroller = document.getElementById("main-scroll");
    if (!scroller) return;
    const updateActive = () => {
      // The last section is often too short to reach the top of the scroll
      // container, so highlight it whenever the page is scrolled to the end.
      if (
        scroller.scrollHeight > scroller.clientHeight + 2 &&
        scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2
      ) {
        const last = [...SECTIONS]
          .reverse()
          .find((section) => document.getElementById(section.id));
        if (last) {
          setActiveSection(last.id);
          return;
        }
      }
      const threshold = scroller.getBoundingClientRect().top + 120;
      let current: string = SECTIONS[0].id;
      for (const section of SECTIONS) {
        const element = document.getElementById(section.id);
        if (element && element.getBoundingClientRect().top <= threshold) {
          current = section.id;
        }
      }
      setActiveSection(current);
    };
    updateActive();
    scroller.addEventListener("scroll", updateActive, { passive: true });
    window.addEventListener("resize", updateActive);
    return () => {
      scroller.removeEventListener("scroll", updateActive);
      window.removeEventListener("resize", updateActive);
    };
  }, [loaded]);

  // Unsaved edits are easy to lose by clicking another tab or pressing a
  // shortcut, so ask before leaving the page.
  const askToLeave = useCallback(async () => {
    try {
      return await confirm(t("settings.leaveConfirm"), {
        title: t("settings.unsaved"),
        kind: "warning",
      });
    } catch {
      return false;
    }
  }, [t]);

  useEffect(() => {
    if (!dirty) return;

    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest("a[href]");
      if (!(anchor instanceof HTMLAnchorElement)) return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname) return;
      event.preventDefault();
      event.stopPropagation();
      void askToLeave().then((ok) => {
        if (ok) navigate(`${url.pathname}${url.search}${url.hash}`);
      });
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const routes: Record<string, string> = {
        "1": "/",
        "2": "/queue",
        "3": "/library",
        l: "/",
      };
      const route = routes[event.key.toLowerCase()];
      if (!route) return;
      event.preventDefault();
      event.stopPropagation();
      void askToLeave().then((ok) => {
        if (ok) navigate(route);
      });
    };

    document.addEventListener("click", onClick, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [askToLeave, dirty, navigate]);

  const goToSection = (id: string) => {
    setActiveSection(id);
    if (window.location.hash === `#${id}`) {
      document.getElementById(id)?.scrollIntoView({ block: "start" });
      document.getElementById(id)?.querySelector<HTMLElement>("h2")?.focus();
    } else {
      navigate({ hash: id }, { replace: true });
    }
  };

  // The store keeps the values shared with the rest of the app; wait until the
  // saved preferences have arrived before rendering the form.
  if (!loaded) {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-live="polite"
        className="mx-auto max-w-3xl p-8"
      >
        <p className="text-muted-foreground text-sm">{t("common.loading")}</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-8 pb-24">
      <header>
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="text-2xl font-semibold focus-visible:outline-none"
        >
          {t("settings.title")}
        </h1>
        <p className="text-muted-foreground mt-1 text-sm">
          {t("settings.subtitle")}
        </p>
      </header>
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {dirty ? t("settings.unsaved") : ""}
      </div>

      <nav
        aria-label={t("settings.sections")}
        className="border-border bg-background/95 sticky top-0 z-10 -mx-8 flex gap-1 overflow-x-auto border-b px-8 py-2 backdrop-blur"
      >
        {SECTIONS.map((section) => (
          <button
            key={section.id}
            type="button"
            onClick={() => goToSection(section.id)}
            aria-current={activeSection === section.id ? "true" : undefined}
            className={cn(
              "focus-visible:ring-ring inline-flex min-h-11 shrink-0 items-center justify-center rounded-md px-3 py-1.5 text-sm font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:outline-none",
              activeSection === section.id
                ? "bg-accent text-accent-foreground"
                : "text-muted-foreground hover:bg-accent/60 hover:text-accent-foreground",
            )}
          >
            {t(section.label)}
          </button>
        ))}
      </nav>

      <div id="settings-downloads" className="scroll-mt-16">
        <DownloadsSection />
      </div>
      <div id="settings-cookies" className="scroll-mt-16">
        <CookiesSection />
      </div>
      <div id="settings-playlists" className="scroll-mt-16">
        <PlaylistsSection />
      </div>
      <div id="settings-notifications" className="scroll-mt-16">
        <NotificationsSection />
      </div>
      <div id="settings-appearance" className="scroll-mt-16">
        <AppearanceSection />
      </div>
      <div id="settings-engine" className="scroll-mt-16">
        <EngineSection />
      </div>
      <div id="settings-troubleshooting" className="scroll-mt-16">
        <TroubleshootingSection />
      </div>
      <div id="settings-updates" className="scroll-mt-16">
        <UpdatesSection
          autoCheck={autoCheckUpdates}
          onAutoCheckChange={(value) => update("autoCheckUpdates", value)}
        />
      </div>

      {!dirty && (
        <div className="flex justify-end">
          <Button onClick={() => void saveSettings()}>
            <Save aria-hidden="true" /> {t("settings.save")}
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
            <Button onClick={() => void saveSettings()}>
              <Save aria-hidden="true" /> {t("settings.save")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
