import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ClipboardCopy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/tauri";
import { copyText } from "@/lib/clipboard";
import { useState } from "react";

export function TroubleshootingSection() {
  const { t } = useTranslation();
  const [collectingDiagnostics, setCollectingDiagnostics] = useState(false);
  const [diagnosticsReport, setDiagnosticsReport] = useState("");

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

  return (
    <section className="border-border bg-card space-y-4 rounded-lg border p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2
          tabIndex={-1}
          className="text-sm font-semibold focus-visible:outline-none"
        >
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
            aria-hidden="true"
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
  );
}
