import { useEffect } from "react";
import { NavLink, Outlet } from "react-router-dom";
import {
  Download,
  Library,
  ListVideo,
  Monitor,
  Moon,
  Settings,
  Sun,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useDownloadStore } from "@/stores/downloadStore";
import { useTheme } from "@/hooks/useTheme";
import type { Theme } from "@/stores/themeStore";

const navItems = [
  { to: "/", label: "Home", icon: Download },
  { to: "/queue", label: "Queue", icon: ListVideo },
  { to: "/library", label: "Library", icon: Library },
  { to: "/settings", label: "Settings", icon: Settings },
];

const THEME_ORDER: Theme[] = ["system", "light", "dark"];
const THEME_ICON = { system: Monitor, light: Sun, dark: Moon } as const;
const THEME_LABEL = {
  system: "System theme",
  light: "Light theme",
  dark: "Dark theme",
} as const;

export function AppShell() {
  const startListener = useDownloadStore((state) => state.startListener);
  const items = useDownloadStore((state) => state.items);
  const { theme, setTheme } = useTheme();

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

  const activeCount = items.filter(
    (item) =>
      item.status === "queued" ||
      item.status === "downloading" ||
      item.status === "paused",
  ).length;

  const ThemeIcon = THEME_ICON[theme];
  const cycleTheme = () => {
    const next =
      THEME_ORDER[(THEME_ORDER.indexOf(theme) + 1) % THEME_ORDER.length];
    setTheme(next);
  };

  return (
    <div className="bg-background text-foreground flex h-screen overflow-hidden">
      <aside className="border-border bg-sidebar flex w-56 shrink-0 flex-col border-r">
        <div className="flex items-center gap-2 px-4 py-4 text-lg font-semibold">
          <Download className="size-5" />
          Media Downloader
        </div>
        <nav className="flex flex-1 flex-col gap-1 px-2">
          {navItems.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === "/"}
              className={({ isActive }) =>
                cn(
                  "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                  isActive
                    ? "bg-sidebar-accent text-sidebar-accent-foreground"
                    : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                )
              }
            >
              <Icon className="size-4" />
              <span className="flex-1">{label}</span>
              {to === "/queue" && activeCount > 0 && (
                <span className="bg-primary text-primary-foreground rounded-full px-1.5 py-0.5 text-[11px] leading-none">
                  {activeCount}
                </span>
              )}
            </NavLink>
          ))}
        </nav>
        <div className="border-border flex items-center justify-between border-t px-3 py-3">
          <span className="text-muted-foreground text-xs">v0.1.0</span>
          <button
            type="button"
            onClick={cycleTheme}
            title={THEME_LABEL[theme]}
            aria-label={THEME_LABEL[theme]}
            className="text-muted-foreground hover:bg-accent hover:text-accent-foreground rounded-md p-1.5 transition-colors"
          >
            <ThemeIcon className="size-4" />
          </button>
        </div>
      </aside>
      <main className="flex-1 overflow-y-auto">
        <Outlet />
      </main>
    </div>
  );
}
