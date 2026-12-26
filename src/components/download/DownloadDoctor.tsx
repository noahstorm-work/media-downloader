import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  diagnose,
  settingsFocusForDiagnosis,
  type DoctorAction,
} from "@/lib/doctor";
import { openFile } from "@/lib/files";
import { useDownloadStore } from "@/stores/downloadStore";

/** Actions that only explain themselves; retry and settings navigate. */
const HINTS: Partial<Record<DoctorAction, string>> = {
  switchPlayerClient: "doctor.hints.switchPlayerClient",
  updateEngine: "doctor.hints.updateEngine",
};

export function DownloadDoctor({
  error,
  rawLog,
  itemId,
  url,
  onRetry,
}: {
  error?: string;
  rawLog: string;
  itemId?: string;
  url?: string;
  onRetry?: () => void;
}) {
  const { t } = useTranslation();
  const diagnosis = diagnose(`${error ?? ""}\n${rawLog}`);
  const navigate = useNavigate();
  const resume = useDownloadStore((state) => state.resume);
  const itemUrl = useDownloadStore((state) =>
    itemId ? state.items.find((item) => item.id === itemId)?.url : undefined,
  );

  if (!diagnosis) return null;

  const targetUrl = itemUrl ?? url;
  const actions = diagnosis.actions.filter(
    (action) => action !== "retry" || Boolean(itemId || onRetry),
  );

  const run = (action: DoctorAction) => {
    switch (action) {
      case "retry":
        if (itemId) void resume(itemId);
        else onRetry?.();
        break;
      case "importCookies":
        // Jump straight to the cookie fields instead of dumping the user at
        // the top of a long settings page. A locked browser store also opens
        // the export guide, since reading the browser directly will keep
        // failing until the user closes it or switches approach.
        navigate(
          diagnosis.code === "cookies"
            ? "/settings?focus=cookies&help=1"
            : "/settings?focus=cookies",
        );
        break;
      case "openSettings": {
        const focus = settingsFocusForDiagnosis(diagnosis.code);
        navigate(focus ? `/settings?focus=${focus}` : "/settings");
        break;
      }
      case "openInBrowser":
        if (targetUrl) void openFile(targetUrl);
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
    <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
      <div className="flex gap-2.5">
        <AlertTriangle
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-400"
        />
        <div className="min-w-0 flex-1">
          <div role="status" aria-live="polite" aria-atomic="true">
            <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">
              {t(`doctor.${diagnosis.code}.title`)}
            </p>
            <p className="text-muted-foreground mt-1 text-xs leading-relaxed">
              {t(`doctor.${diagnosis.code}.message`)}
            </p>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {actions.map((action, index) => (
              <Button
                key={action}
                type="button"
                size="sm"
                variant={index === 0 ? "default" : "outline"}
                onClick={() => run(action)}
                className="px-2.5 text-xs"
              >
                {t(`doctor.actions.${action}`)}
              </Button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
