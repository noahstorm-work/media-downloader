import { describe, expect, it } from "vitest";
import { diagnose } from "./doctor";
import en from "./locales/en.json";

/** Every diagnosis code must have a matching translation entry. */
const CODES = [
  "forbidden",
  "auth",
  "po_token",
  "js_runtime",
  "challenge",
  "format",
  "private",
  "unavailable",
];

describe("diagnose", () => {
  it("maps 403 errors to the forbidden diagnosis", () => {
    expect(diagnose("ERROR: HTTP Error 403: Forbidden")).toEqual({
      code: "forbidden",
      actions: ["updateEngine", "switchPlayerClient", "importCookies"],
    });
  });

  it("detects sign-in and cookie problems", () => {
    expect(diagnose("Sign in to confirm you are not a bot")?.code).toBe("auth");
    expect(diagnose("Use --cookies-from-browser")?.code).toBe("auth");
  });

  it("detects a missing JavaScript runtime", () => {
    expect(
      diagnose("No supported JavaScript runtime could be found")?.code,
    ).toBe("js_runtime");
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

  it("returns null for unknown output", () => {
    expect(diagnose("[download] 100% of 3.2MiB")).toBeNull();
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
    ]) {
      expect(actions[action], action).toBeTruthy();
    }
  });
});
