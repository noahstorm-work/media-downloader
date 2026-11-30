import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { diagnose, type DoctorAction } from "@/lib/doctor";
import { openFile } from "@/lib/files";
import { useDownloadStore } from "@/stores/downloadStore";

/** Actions that only explain themselves; retry and settings navigate. */
const HINTS: Partial<Record<DoctorAction, string>> = {
  importCookies: "doctor.hints.importCookies",
  switchPlayerClient: "doctor.hints.switchPlayerClient",
  updateEngine: "doctor.hints.updateEngine",
};

export function DownloadDoctor({
  rawLog,
  itemId,
}: {
  rawLog: string;
  itemId?: string;
}) {
  const { t } = useTranslation();
  const diagnosis = diagnose(rawLog);
  const navigate = useNavigate();
  const resume = useDownloadStore((state) => state.resume);
  const itemUrl = useDownloadStore((state) =>
    itemId ? state.items.find((item) => item.id === itemId)?.url : undefined,
  );

  if (!diagnosis) return null;

  const run = (action: DoctorAction) => {
    switch (action) {
      case "retry":
        if (itemId) void resume(itemId);
        break;
      case "openSettings":
        navigate("/settings");
        break;
      case "openInBrowser":
        if (itemUrl) void openFile(itemUrl);
        break;
      default: {
        const hint = HINTS[action];
        toast.info(
          t(`doctor.actions.${action}`),
          hint ? { description: t(hint) } : undefined,
        );
        break;
      }
    }
  };

  return (
    <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2">
      <p className="text-xs font-semibold text-amber-700 dark:text-amber-400">
        {t(`doctor.${diagnosis.code}.title`)}
      </p>
      <p className="text-muted-foreground mt-0.5 text-xs">
        {t(`doctor.${diagnosis.code}.message`)}
      </p>
      <div className="mt-1.5 flex flex-wrap gap-1">
        {diagnosis.actions.map((action) => (
          <button
            key={action}
            type="button"
            onClick={() => run(action)}
            className="border-border hover:bg-accent rounded border px-2 py-0.5 text-xs transition-colors"
          >
            {t(`doctor.actions.${action}`)}
          </button>
        ))}
      </div>
    </div>
  );
}
