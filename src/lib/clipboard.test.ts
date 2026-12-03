import { afterEach, describe, expect, it, vi } from "vitest";
import { copyText } from "./clipboard";

function setClipboard(value: unknown) {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value,
  });
}

describe("copyText", () => {
  afterEach(() => {
    setClipboard(undefined);
    document.execCommand = undefined as unknown as typeof document.execCommand;
  });

  it("uses the async clipboard when available", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setClipboard({ writeText });

    await copyText("hello");

    expect(writeText).toHaveBeenCalledWith("hello");
  });

  it("falls back when the async clipboard rejects", async () => {
    setClipboard({ writeText: vi.fn().mockRejectedValue(new Error("denied")) });
    const execCommand = vi.fn().mockReturnValue(true);
    document.execCommand = execCommand;

    await copyText("hello");

    expect(execCommand).toHaveBeenCalledWith("copy");
  });

  it("throws when neither clipboard path works", async () => {
    setClipboard(undefined);
    document.execCommand = vi.fn().mockReturnValue(false);

    await expect(copyText("hello")).rejects.toThrow();
  });
});
