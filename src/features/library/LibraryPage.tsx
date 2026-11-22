import { useState } from "react";
import { useTranslation } from "react-i18next";
import { openPath, revealItemInDir } from "@tauri-apps/plugin-opener";
import { ExternalLink, FolderOpen, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatBytes, formatDuration } from "@/lib/format";
import { useDownloadStore } from "@/stores/downloadStore";

export function LibraryPage() {
  const { t } = useTranslation();
  const items = useDownloadStore((state) => state.items);
  const [query, setQuery] = useState("");

  const completed = items.filter((item) => item.status === "completed");
  const normalized = query.trim().toLowerCase();
  const filtered = completed.filter((item) => {
    if (!normalized) return true;
    return (
      (item.title ?? "").toLowerCase().includes(normalized) ||
      (item.uploader ?? "").toLowerCase().includes(normalized)
    );
  });

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-8">
      <header className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">{t("library.title")}</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            {t("library.files", { count: completed.length })}
          </p>
        </div>
        <div className="relative w-72">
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

      {filtered.length === 0 && (
        <p className="border-border text-muted-foreground rounded-lg border border-dashed p-10 text-center text-sm">
          {completed.length === 0 ? t("library.empty") : t("library.noResults")}
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {filtered.map((item) => (
          <article
            key={item.id}
            className="border-border bg-card overflow-hidden rounded-lg border"
          >
            {item.thumbnail ? (
              <img
                src={item.thumbnail}
                alt=""
                className="aspect-video w-full object-cover"
              />
            ) : (
              <div className="bg-muted text-muted-foreground flex aspect-video w-full items-center justify-center text-xs">
                {item.format.kind === "audio"
                  ? t("common.audio")
                  : t("common.video")}
              </div>
            )}
            <div className="space-y-2 p-3">
              <h3 className="line-clamp-2 text-sm font-medium">
                {item.title ?? item.url}
              </h3>
              <p className="text-muted-foreground text-xs">
                {item.uploader ?? t("common.unknown")} ·{" "}
                {formatDuration(item.duration)} · {formatBytes(item.totalSize)}
              </p>
              <div className="flex gap-1 pt-1">
                {item.outputPath && (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void openPath(item.outputPath!)}
                    >
                      <ExternalLink /> {t("common.open")}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void revealItemInDir(item.outputPath!)}
                    >
                      <FolderOpen /> {t("common.folder")}
                    </Button>
                  </>
                )}
              </div>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
