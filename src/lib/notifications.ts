import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification";

/** Ask for notification permission once; returns whether it is granted. */
async function ensureNotificationPermission(): Promise<boolean> {
  try {
    if (await isPermissionGranted()) return true;
    return (await requestPermission()) === "granted";
  } catch {
    return false;
  }
}

/**
 * Show a desktop notification if the platform allows it. Notifications are a
 * convenience: failures are swallowed so they can never break the queue.
 */
export async function sendDesktopNotification(
  title: string,
  body: string,
): Promise<boolean> {
  if (!(await ensureNotificationPermission())) return false;
  try {
    sendNotification({ title, body });
    return true;
  } catch {
    return false;
  }
}
