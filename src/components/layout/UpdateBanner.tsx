import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { ArrowRight, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useUpdateStore } from "@/stores/updateStore";

/**
 * A single line above the page when a newer release was found at launch.
 * It never starts a download; the user reviews the update in Settings.
 */
export function UpdateBanner() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const status = useUpdateStore((state) => state.status);
  const release = useUpdateStore((state) => state.release);
  const dismissed = useUpdateStore((state) => state.dismissed);
  const dismiss = useUpdateStore((state) => state.dismiss);

  if (status !== "available" || !release || dismissed) return null;

  return (
    <div className="border-primary/20 bg-primary/10 border-b">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-8 py-2">
        <p className="flex-1 text-sm" role="status">
          {t("updates.banner", { version: release.version })}
        </p>
        <Button
          type="button"
          size="sm"
          onClick={() => navigate("/settings#updates")}
        >
          {t("updates.review")}
          <ArrowRight aria-hidden="true" />
        </Button>
        <button
          type="button"
          onClick={dismiss}
          aria-label={t("updates.dismiss")}
          title={t("updates.dismiss")}
          className="text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:ring-ring flex size-11 items-center justify-center rounded-md transition-colors focus-visible:ring-2 focus-visible:outline-none"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
