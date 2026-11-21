import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { ACTION_LABEL, diagnose, type DoctorAction } from "@/lib/doctor";
import { useDownloadStore } from "@/stores/downloadStore";

export function DownloadDoctor({
  rawLog,
  itemId,
}: {
  rawLog: string;
  itemId?: string;
}) {
  const diagnosis = diagnose(rawLog);
  const navigate = useNavigate();
  const resume = useDownloadStore((state) => state.resume);

  if (!diagnosis) return null;

  const run = (action: DoctorAction) => {
    switch (action) {
      case "retry":
        if (itemId) void resume(itemId);
        break;
      case "openSettings":
        navigate("/settings");
        break;
      case "importCookies":
        toast.info("Cookie import", {
          description:
            "Export cookies.txt from your browser and set it in Settings (coming in the next update).",
        });
        break;
      case "switchPlayerClient":
        toast.info("Player client override", {
          description:
            "Try the web_safari client in Settings. If it still fails, update the engine.",
        });
        break;
      case "updateEngine":
        toast.info("Update the engine", {
          description:
            "Download the latest yt-dlp release from the project page.",
        });
        break;
    }
  };

  return (
    <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2">
      <p className="text-xs font-semibold text-amber-700 dark:text-amber-400">
        {diagnosis.title}
      </p>
      <p className="text-muted-foreground mt-0.5 text-xs">
        {diagnosis.message}
      </p>
      <div className="mt-1.5 flex flex-wrap gap-1">
        {diagnosis.actions.map((action) => (
          <button
            key={action}
            type="button"
            onClick={() => run(action)}
            className="border-border hover:bg-accent rounded border px-2 py-0.5 text-xs transition-colors"
          >
            {ACTION_LABEL[action]}
          </button>
        ))}
      </div>
    </div>
  );
}
