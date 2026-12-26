import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { BellRing } from "lucide-react";
import { Button } from "@/components/ui/button";
import { sendDesktopNotification } from "@/lib/notifications";
import { useSettingsStore } from "@/stores/settingsStore";
import { hintId } from "./fieldIds";

export function NotificationsSection() {
  const { t } = useTranslation();
  const settings = useSettingsStore((state) => state.settings);
  const update = useSettingsStore((state) => state.update);

  const sendTest = async () => {
    const sent = await sendDesktopNotification(
      t("settings.notifications.testTitle"),
      t("settings.notifications.testBody"),
    );
    if (sent) toast.success(t("settings.notifications.testSent"));
    else toast.error(t("settings.notifications.testDenied"));
  };

  return (
    <section className="border-border bg-card space-y-4 rounded-lg border p-5">
      <h2
        tabIndex={-1}
        className="text-sm font-semibold focus-visible:outline-none"
      >
        {t("settings.notificationSection")}
      </h2>
      <div className="space-y-1">
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input
            id="settings-notify-complete"
            type="checkbox"
            checked={settings.notifyOnComplete}
            onChange={(event) =>
              update("notifyOnComplete", event.target.checked)
            }
            aria-describedby={hintId("settings-notify-complete")}
            className="size-4"
          />
          {t("settings.notifications.complete")}
        </label>
        <p
          id={hintId("settings-notify-complete")}
          className="text-muted-foreground text-xs"
        >
          {t("settings.notifications.completeHint")}
        </p>
      </div>
      <div className="space-y-1">
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input
            id="settings-notify-failed"
            type="checkbox"
            checked={settings.notifyOnFailed}
            onChange={(event) => update("notifyOnFailed", event.target.checked)}
            aria-describedby={hintId("settings-notify-failed")}
            className="size-4"
          />
          {t("settings.notifications.failed")}
        </label>
        <p
          id={hintId("settings-notify-failed")}
          className="text-muted-foreground text-xs"
        >
          {t("settings.notifications.failedHint")}
        </p>
      </div>
      <p className="text-muted-foreground text-xs">
        {t("settings.notifications.hint")}
      </p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => void sendTest()}
      >
        <BellRing aria-hidden="true" /> {t("settings.notifications.test")}
      </Button>
    </section>
  );
}
