import { describe, expect, it } from "vitest";
import { diagnose, settingsFocusForDiagnosis } from "./doctor";
import en from "./locales/en.json";

/** Every diagnosis code must have a matching translation entry. */
const CODES = [
  "forbidden",
  "bot_check",
  "rate_limited",
  "age_restricted",
  "auth",
  "cookies",
  "po_token",
  "js_runtime",
  "challenge",
  "format",
  "unsupported",
  "private",
  "unavailable",
  "region",
];

describe("diagnose", () => {
  it("maps 403 errors to the forbidden diagnosis", () => {
    expect(diagnose("ERROR: HTTP Error 403: Forbidden")).toEqual({
      code: "forbidden",
      actions: ["updateEngine", "switchPlayerClient", "importCookies", "retry"],
    });
  });

  it("detects sign-in and cookie problems", () => {
    expect(diagnose("Use --cookies-from-browser")?.code).toBe("auth");
    expect(diagnose("Sign in to confirm you're not a bot")?.code).toBe(
      "bot_check",
    );
  });

  it("explains private and age-restricted videos instead of automation checks", () => {
    expect(
      diagnose(
        "ERROR: [youtube] abc: Private video. If the owner of this video has granted you access, please sign in. Use --cookies-from-browser or --cookies for the authentication.",
      ),
    ).toEqual({ code: "private", actions: ["importCookies", "retry"] });
    expect(
      diagnose(
        "ERROR: [youtube] abc: Sign in to confirm your age. This video may be inappropriate for some users. Use --cookies-from-browser or --cookies for the authentication.",
      ),
    ).toEqual({ code: "age_restricted", actions: ["importCookies", "retry"] });
  });

  it("treats YouTube's bot wall as a rate limit, not a login wall", () => {
    expect(
      diagnose(
        "ERROR: [youtube] abc: Sign in to confirm you're not a bot. Use --cookies-from-browser or --cookies for the authentication.",
      ),
    ).toEqual({
      code: "bot_check",
      actions: ["importCookies", "openSettings", "retry"],
    });
    expect(
      diagnose("ERROR: [youtube] abc: Sign in to confirm you are not a bot")
        ?.code,
    ).toBe("bot_check");
  });

  it("treats YouTube session rate limits as temporary", () => {
    expect(
      diagnose(
        "ERROR: [youtube] abc: This content isn't available, try again later. The current session has been rate-limited by YouTube for up to an hour.",
      ),
    ).toEqual({
      code: "rate_limited",
      actions: ["retry", "importCookies", "openSettings"],
    });
    expect(diagnose("ERROR: HTTP Error 429: Too Many Requests")?.code).toBe(
      "rate_limited",
    );
  });

  it("explains a cookies file that is not in Netscape format", () => {
    expect(
      diagnose(
        "ERROR: 'C:\\Users\\me\\cookies.txt' does not look like a Netscape format cookies file",
      ),
    ).toEqual({
      code: "cookies",
      actions: ["importCookies", "updateEngine", "retry"],
    });
  });

  it("explains a browser cookie store it cannot read", () => {
    expect(diagnose("ERROR: Could not copy Chrome cookie database")?.code).toBe(
      "cookies",
    );
    expect(diagnose("ERROR: Unsupported browser: chromee")?.code).toBe(
      "cookies",
    );
  });

  it("detects a missing JavaScript runtime", () => {
    expect(diagnose("No supported JavaScript runtime could be found")).toEqual({
      code: "js_runtime",
      actions: ["updateEngine", "openSettings", "retry"],
    });
  });

  it("detects a failed signature challenge", () => {
    expect(
      diagnose("WARNING: [youtube] abc: Signature solving failed")?.code,
    ).toBe("challenge");
    expect(diagnose("Some formats may be missing")?.code).toBe("challenge");
  });

  it("detects an unavailable format and suggests the engine update", () => {
    expect(diagnose("Requested format is not available")).toEqual({
      code: "format",
      actions: ["updateEngine", "retry"],
    });
  });

  it("opens an unavailable video in the browser to check it", () => {
    expect(
      diagnose(
        "ERROR: [youtube] Z4ToN6emnFk: Video unavailable. This video is not available",
      ),
    ).toEqual({
      code: "unavailable",
      actions: ["openInBrowser", "openSettings"],
    });
  });

  it("treats removed and copyright-blocked videos as unavailable", () => {
    expect(
      diagnose(
        "ERROR: [youtube] abc: This video has been removed for violating YouTube's Community Guidelines",
      )?.code,
    ).toBe("unavailable");
    expect(
      diagnose(
        "ERROR: [youtube] abc: Video unavailable. It was removed following a copyright removal request by SME",
      )?.code,
    ).toBe("unavailable");
    expect(
      diagnose(
        "ERROR: [youtube] abc: Video unavailable. This video has been removed by the uploader",
      )?.code,
    ).toBe("unavailable");
  });

  it("treats a removed page as unavailable", () => {
    expect(diagnose("ERROR: [dailymotion] x2hwqn9: Not found.")?.code).toBe(
      "unavailable",
    );
    expect(
      diagnose(
        "ERROR: [Bandcamp] some-track: Unable to download webpage: HTTP Error 404: Not Found",
      )?.code,
    ).toBe("unavailable");
    expect(diagnose("ERROR: [mixcloud] Track not found")?.code).toBe(
      "unavailable",
    );
    expect(
      diagnose("ERROR: [twitch:clips] abc: This clip is no longer available")
        ?.code,
    ).toBe("unavailable");
    expect(diagnose("ERROR: [kick:clip] clip_01: Clip not found")?.code).toBe(
      "unavailable",
    );
    expect(
      diagnose("ERROR: [jamendo] 999999999: list index out of range")?.code,
    ).toBe("unavailable");
    expect(
      diagnose(
        "ERROR: [loom] 00000000000000000000000000000000: No video formats found!",
      )?.code,
    ).toBe("unavailable");
  });

  it("detects a video that is blocked in the user s country", () => {
    expect(
      diagnose(
        "ERROR: [youtube] abc: The uploader has not made this video available in your country",
      ),
    ).toEqual({ code: "region", actions: ["openSettings", "retry"] });
    expect(
      diagnose(
        "ERROR: [TikTok] 123: Your IP address is blocked from accessing this post",
      )?.code,
    ).toBe("region");
    expect(
      diagnose(
        "ERROR: [BiliBili] 1GJ: This video may be deleted or geo-restricted",
      )?.code,
    ).toBe("region");
  });

  it("explains a link the engine has no extractor for", () => {
    expect(diagnose("ERROR: Unsupported URL: https://example.com/x")).toEqual({
      code: "unsupported",
      actions: ["updateEngine", "openInBrowser"],
    });
    expect(diagnose("ERROR: No suitable extractor found")?.code).toBe(
      "unsupported",
    );
    expect(
      diagnose(
        "ERROR: [wikimedia.org] File:Example.jpg: Unable to extract video info",
      )?.code,
    ).toBe("unsupported");
  });

  it("returns null for unknown output", () => {
    expect(diagnose("[download] 100% of 3.2MiB")).toBeNull();
  });

  it("sends every settings diagnosis to the right section", () => {
    expect(settingsFocusForDiagnosis("bot_check")).toBe("proxy");
    expect(settingsFocusForDiagnosis("rate_limited")).toBe("proxy");
    expect(settingsFocusForDiagnosis("region")).toBe("proxy");
    expect(settingsFocusForDiagnosis("js_runtime")).toBe("engine");
    expect(settingsFocusForDiagnosis("unavailable")).toBe("cookies");
    expect(settingsFocusForDiagnosis("format")).toBeNull();
  });

  it("has translations for every diagnosis and action", () => {
    const doctor = en.doctor as Record<string, unknown>;
    for (const code of CODES) {
      const entry = doctor[code] as { title?: string; message?: string };
      expect(entry.title, code).toBeTruthy();
      expect(entry.message, code).toBeTruthy();
    }
    const actions = doctor.actions as Record<string, string>;
    for (const action of [
      "importCookies",
      "switchPlayerClient",
      "updateEngine",
      "retry",
      "openSettings",
      "openInBrowser",
    ]) {
      expect(actions[action], action).toBeTruthy();
    }
  });
});
