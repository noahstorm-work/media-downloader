export type DoctorAction =
  | "importCookies"
  | "switchPlayerClient"
  | "updateEngine"
  | "retry"
  | "openSettings"
  | "openInBrowser";

export interface Diagnosis {
  /** Translation key suffix under `doctor.<code>`. */
  code: string;
  actions: DoctorAction[];
}

export type SettingsFocusSection = "cookies" | "proxy" | "engine";

/** Where "Open settings" should land for a diagnosis. */
export function settingsFocusForDiagnosis(
  code: string,
): SettingsFocusSection | null {
  switch (code) {
    case "bot_check":
    case "rate_limited":
    case "region":
      return "proxy";
    case "js_runtime":
      return "engine";
    case "unavailable":
      return "cookies";
    default:
      return null;
  }
}

/** Map yt-dlp's error output to a friendly, translatable diagnosis. */
export function diagnose(rawLog: string): Diagnosis | null {
  const lower = rawLog.toLowerCase();

  if (lower.includes("http error 403") || lower.includes("403: forbidden")) {
    return {
      code: "forbidden",
      actions: ["updateEngine", "switchPlayerClient", "importCookies", "retry"],
    };
  }

  // YouTube's bot wall is a rate limit on the address, not a login wall for
  // this link. Keep it ahead of the generic sign-in match so the fix points at
  // pacing, cookies and the network rather than a private video.
  if (lower.includes("sign in to confirm") && lower.includes("not a bot")) {
    return {
      code: "bot_check",
      actions: ["importCookies", "openSettings", "retry"],
    };
  }

  // A per-session rate limit is temporary; it clears after a cool-down or with
  // fresh cookies, unlike a private or removed video.
  if (
    lower.includes("rate-limited by youtube") ||
    lower.includes("current session has been rate-limited") ||
    lower.includes("http error 429") ||
    lower.includes("too many requests")
  ) {
    return {
      code: "rate_limited",
      actions: ["retry", "importCookies", "openSettings"],
    };
  }

  // Check this before the general cookie match: a locked browser store is a
  // local problem with a different fix than "you need to sign in".
  if (
    lower.includes("unsupported browser") ||
    lower.includes("failed to decrypt") ||
    (lower.includes("could not copy") && lower.includes("cookie")) ||
    (lower.includes("cookie") && lower.includes("database")) ||
    lower.includes("does not look like a netscape")
  ) {
    return {
      code: "cookies",
      actions: ["importCookies", "updateEngine", "retry"],
    };
  }

  // Private and age-gated videos are not automation checks: yt-dlp's message
  // mentions cookies only as the flag to use, so match them before the
  // generic cookie/sign-in branch below.
  if (lower.includes("private video")) {
    return { code: "private", actions: ["importCookies", "retry"] };
  }

  if (lower.includes("sign in to confirm your age")) {
    return { code: "age_restricted", actions: ["importCookies", "retry"] };
  }

  if (lower.includes("sign in to confirm") || lower.includes("cookie")) {
    return { code: "auth", actions: ["importCookies", "retry"] };
  }

  if (lower.includes("po token") || lower.includes("proof of origin")) {
    return {
      code: "po_token",
      actions: ["importCookies", "updateEngine", "retry"],
    };
  }

  if (lower.includes("no supported javascript runtime")) {
    return {
      code: "js_runtime",
      actions: ["updateEngine", "openSettings", "retry"],
    };
  }

  if (
    lower.includes("signature solving failed") ||
    lower.includes("n challenge solving failed") ||
    lower.includes("some formats may be missing")
  ) {
    return { code: "challenge", actions: ["updateEngine", "retry"] };
  }

  if (
    lower.includes("unsupported url") ||
    lower.includes("no suitable extractor") ||
    // The extractor matched the page but found no media on it, which is how
    // a Wikimedia file page without a video reports itself.
    lower.includes("unable to extract video info")
  ) {
    return {
      code: "unsupported",
      actions: ["updateEngine", "openInBrowser"],
    };
  }

  if (lower.includes("requested format is not available")) {
    return { code: "format", actions: ["updateEngine", "retry"] };
  }

  if (
    lower.includes("not available in your country") ||
    lower.includes("not made this video available in your country") ||
    lower.includes("geo-restricted") ||
    lower.includes("geo restricted") ||
    lower.includes("ip address is blocked")
  ) {
    return { code: "region", actions: ["openSettings", "retry"] };
  }

  if (
    lower.includes("video is unavailable") ||
    lower.includes("video unavailable") ||
    lower.includes("video is not available") ||
    lower.includes("video has been removed") ||
    lower.includes("video has been deleted") ||
    lower.includes("removed for violating") ||
    lower.includes("removed by the uploader") ||
    lower.includes("copyright removal") ||
    lower.includes("blocked due to the claimed content") ||
    lower.includes("account associated with this video has been terminated") ||
    lower.includes(": not found") ||
    lower.includes("video not found") ||
    lower.includes("track not found") ||
    lower.includes("clip not found") ||
    lower.includes("no longer available") ||
    lower.includes("http error 404") ||
    lower.includes("list index out of range") ||
    lower.includes("no video formats found")
  ) {
    return { code: "unavailable", actions: ["openInBrowser", "openSettings"] };
  }

  return null;
}
