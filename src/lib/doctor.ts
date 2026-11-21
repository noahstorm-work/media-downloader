export type DoctorAction =
  | "importCookies"
  | "switchPlayerClient"
  | "updateEngine"
  | "retry"
  | "openSettings";

export interface Diagnosis {
  code: string;
  title: string;
  message: string;
  actions: DoctorAction[];
}

export function diagnose(rawLog: string): Diagnosis | null {
  const lower = rawLog.toLowerCase();

  if (lower.includes("http error 403") || lower.includes("403: forbidden")) {
    return {
      code: "forbidden",
      title: "YouTube refused the request (403)",
      message:
        "YouTube blocked this download. This usually means the format needs a newer yt-dlp, a different player client, or sign-in cookies.",
      actions: ["updateEngine", "switchPlayerClient", "importCookies"],
    };
  }

  if (lower.includes("sign in to confirm") || lower.includes("cookie")) {
    return {
      code: "auth",
      title: "Sign-in required",
      message:
        "YouTube thinks this is automated traffic. Import cookies from your browser or sign in to continue.",
      actions: ["importCookies", "retry"],
    };
  }

  if (lower.includes("po token") || lower.includes("proof of origin")) {
    return {
      code: "po_token",
      title: "Proof-of-origin token required",
      message:
        "YouTube now requires a proof-of-origin token for this video. Import cookies or update the engine.",
      actions: ["importCookies", "updateEngine", "retry"],
    };
  }

  if (lower.includes("no supported javascript runtime")) {
    return {
      code: "js_runtime",
      title: "JavaScript runtime missing",
      message:
        "yt-dlp needs Deno (or Node.js) to solve YouTube's signature challenge.",
      actions: ["updateEngine", "openSettings"],
    };
  }

  if (lower.includes("requested format is not available")) {
    return {
      code: "format",
      title: "That format is not available",
      message:
        "The selected quality is not offered for this video. Try a lower quality or the automatic best option.",
      actions: ["retry"],
    };
  }

  if (lower.includes("private video")) {
    return {
      code: "private",
      title: "This video is private",
      message:
        "The uploader restricted this video. Import cookies if it is yours.",
      actions: ["importCookies"],
    };
  }

  if (
    lower.includes("video is unavailable") ||
    lower.includes("video unavailable")
  ) {
    return {
      code: "unavailable",
      title: "Video unavailable",
      message: "The video was removed, is region-locked, or is members-only.",
      actions: ["openSettings"],
    };
  }

  return null;
}

export const ACTION_LABEL: Record<DoctorAction, string> = {
  importCookies: "Import cookies",
  switchPlayerClient: "Switch player client",
  updateEngine: "Update engine",
  retry: "Retry",
  openSettings: "Open settings",
};
