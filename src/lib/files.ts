import { toast } from "sonner";
import i18n from "@/lib/i18n";
import { api } from "@/lib/tauri";

/** Open a downloaded file (or folder) with the system default application. */
export async function openFile(path: string): Promise<void> {
  try {
    await api.openPath(path);
  } catch (error) {
    toast.error(i18n.t("files.openFailed"), { description: String(error) });
  }
}

/** Reveal a downloaded file in the system file manager. */
export async function revealFile(path: string): Promise<void> {
  try {
    await api.revealPath(path);
  } catch (error) {
    toast.error(i18n.t("files.revealFailed"), { description: String(error) });
  }
}
