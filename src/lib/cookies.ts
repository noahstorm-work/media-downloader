import type { CookieCheck } from "./types";

/**
 * Pick the translation key for a cookie probe result. Kept out of the
 * component so the status-to-copy contract is covered by unit tests.
 */
export function cookieCheckMessageKey(check: CookieCheck): string {
  if (check.status !== "ok") {
    return `settings.cookiesTest.results.${check.status}`;
  }
  if (check.source === "file") return "settings.cookiesTest.results.okFile";
  if (check.cookieCount === undefined) {
    return "settings.cookiesTest.results.okBrowserUnknown";
  }
  return "settings.cookiesTest.results.okBrowser";
}

/** Only a successful read earns the green panel; everything else needs action. */
export function cookieCheckSucceeded(check: CookieCheck): boolean {
  return check.status === "ok";
}

/** The yt-dlp message adds the missing profile path; show it for these codes. */
export function cookieCheckShowsDetail(check: CookieCheck): boolean {
  return (
    check.detail !== undefined &&
    (check.status === "unavailable" || check.status === "failed")
  );
}
