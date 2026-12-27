import { expect, test } from "@playwright/test";
import { installTauriMock } from "./fixtures";

test.beforeEach(async ({ page }) => {
  await installTauriMock(page);
});

test("fetches metadata, queues a video and lands on the queue", async ({
  page,
}) => {
  await page.goto("/");

  await expect(page.getByRole("heading", { name: "Download" })).toBeVisible();

  await page
    .getByLabel("Video, track or playlist URL")
    .fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await page.getByRole("button", { name: "Fetch" }).click();

  await expect(
    page.getByRole("heading", { name: "Sample Video Title" }),
  ).toBeVisible();
  await expect(page.getByText("1 format available")).toBeVisible();

  await page.getByRole("button", { name: "Add to queue" }).click();

  await expect(page).toHaveURL(/\/queue$/);
  await expect(
    page.getByRole("heading", { name: "Sample Video Title" }),
  ).toBeVisible();
  await expect(page.getByText(/1 active[\s\S]*0 finished/)).toBeVisible();
});

test("keeps the lookup and the link when switching tabs", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => {
    const original = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "fetch_metadata") {
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
      return original(cmd, args);
    };
  });

  const url = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
  await page.getByLabel("Video, track or playlist URL").fill(url);
  await page.getByRole("button", { name: "Fetch" }).click();
  await expect(
    page.getByText("Fetching formats… Large playlists can take a minute."),
  ).toBeVisible();

  await page.getByRole("link", { name: "Library" }).click();
  await expect(page).toHaveURL(/\/library$/);
  await page.waitForTimeout(800);
  await page.getByRole("link", { name: "Download" }).click();

  await expect(page.getByLabel("Video, track or playlist URL")).toHaveValue(
    url,
  );
  await expect(
    page.getByRole("heading", { name: "Sample Video Title" }),
  ).toBeVisible();
});

test("cancels an in-flight lookup", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => {
    const original = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "fetch_metadata") {
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
      return original(cmd, args);
    };
  });

  await page
    .getByLabel("Video, track or playlist URL")
    .fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await page.getByRole("button", { name: "Fetch" }).click();
  await expect(
    page.getByText("Fetching formats… Large playlists can take a minute."),
  ).toBeVisible();

  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText("Paste a link to begin.")).toBeVisible();

  // A late response from the cancelled lookup must not replace the empty state.
  await page.waitForTimeout(1200);
  await expect(
    page.getByRole("heading", { name: "Sample Video Title" }),
  ).toHaveCount(0);
});

test("switches to audio-only before queueing", async ({ page }) => {
  await page.goto("/");
  await page
    .getByLabel("Video, track or playlist URL")
    .fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await page.getByRole("button", { name: "Fetch" }).click();

  await page.getByRole("button", { name: "Audio only" }).click();
  await expect(
    page.getByRole("combobox", { name: "Format", exact: true }),
  ).toHaveValue("mp3");

  // Common bitrates are always offered, independent of the source codec.
  const bitrate = page.getByRole("combobox", { name: "Bitrate", exact: true });
  await expect(bitrate).toHaveValue("best");
  await expect(bitrate.getByRole("option", { name: "320 kbps" })).toHaveCount(
    1,
  );
  await bitrate.selectOption("192");
  await expect(bitrate).toHaveValue("192");

  // Lossless containers do not use a bitrate.
  await page
    .getByRole("combobox", { name: "Format", exact: true })
    .selectOption("flac");
  await expect(page.getByText("Lossless (bitrate not used)")).toBeVisible();

  await page.getByRole("button", { name: "Add to queue" }).click();
  await expect(page).toHaveURL(/\/queue$/);
});

test("treats a track page as audio-only", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => {
    const original = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "fetch_metadata") {
        return {
          video: {
            id: "flickermood",
            title: "Flickermood",
            webpageUrl: "https://soundcloud.com/forss/flickermood",
            uploader: "Forss",
            duration: 214,
            thumbnail: "",
            isLive: false,
            formats: [
              {
                formatId: "aac_160k",
                ext: "m4a",
                vcodec: "none",
                acodec: "mp4a",
                abr: 160,
                quality: "160 kbps",
                kind: "audio",
              },
            ],
            subtitles: [],
          },
        };
      }
      if (cmd === "queue_download") {
        (
          window as unknown as { __lastQueueRequest?: unknown }
        ).__lastQueueRequest = args?.request;
      }
      return original(cmd, args);
    };
  });

  await page
    .getByLabel("Video, track or playlist URL")
    .fill("https://soundcloud.com/forss/flickermood");
  await page.getByRole("button", { name: "Fetch" }).click();

  await expect(page.getByRole("button", { name: "Video" })).toBeDisabled();
  await expect(
    page.getByText(
      "This source has no video stream, so it will be saved as audio.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: "Format", exact: true }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Add to queue" }).click();
  await expect(page).toHaveURL(/\/queue$/);

  const queued = await page.evaluate(
    () =>
      (
        window as unknown as {
          __lastQueueRequest?: { format: { kind: string } };
        }
      ).__lastQueueRequest,
  );
  expect(queued?.format.kind).toBe("audio");
});

test("fills the URL from a dropped link", async ({ page }) => {
  await page.goto("/");

  const dataTransfer = await page.evaluateHandle(() => {
    const data = new DataTransfer();
    data.setData(
      "text/uri-list",
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    );
    return data;
  });
  await page
    .getByLabel("Video, track or playlist URL")
    .dispatchEvent("drop", { dataTransfer });

  await expect(page.getByLabel("Video, track or playlist URL")).toHaveValue(
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  );
});

test("remembers the last audio format and bitrate", async ({ page }) => {
  await page.goto("/");
  await page
    .getByLabel("Video, track or playlist URL")
    .fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await page.getByRole("button", { name: "Fetch" }).click();
  await page.getByRole("button", { name: "Audio only" }).click();
  await page
    .getByRole("combobox", { name: "Format", exact: true })
    .selectOption("opus");
  await page
    .getByRole("combobox", { name: "Bitrate", exact: true })
    .selectOption("320");

  await page.reload();
  await page
    .getByLabel("Video, track or playlist URL")
    .fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await page.getByRole("button", { name: "Fetch" }).click();

  await expect(
    page.getByRole("combobox", { name: "Format", exact: true }),
  ).toHaveValue("opus");
  await expect(
    page.getByRole("combobox", { name: "Bitrate", exact: true }),
  ).toHaveValue("320");
});

test("clears the link with the inline button", async ({ page }) => {
  await page.goto("/");

  const input = page.getByLabel("Video, track or playlist URL");
  await input.fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await page.getByRole("button", { name: "Clear link" }).click();

  await expect(input).toHaveValue("");
  await expect(input).toBeFocused();
});

test("explains a video that YouTube will not serve", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => {
    const original = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "fetch_metadata") {
        throw new Error(
          "ERROR: [youtube] Z4ToN6emnFk: Video unavailable. This video is not available",
        );
      }
      return original(cmd, args);
    };
  });

  await page
    .getByLabel("Video, track or playlist URL")
    .fill("https://www.youtube.com/watch?v=Z4ToN6emnFk");
  await page.getByRole("button", { name: "Fetch" }).click();

  await expect(
    page.getByText("Video unavailable", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Open in browser" }),
  ).toBeVisible();
  await expect(page.getByText("Technical details")).toBeVisible();
});

test("offers a skip link to keyboard users", async ({ page }) => {
  // Home autofocuses the URL field, so test the first tab stop on a page
  // that does not move focus into the content.
  await page.goto("/library");

  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("link", { name: "Skip to content" }),
  ).toBeVisible();

  await page.keyboard.press("Enter");
  await expect(page.locator("#main-scroll")).toBeFocused();
});

test("leads from a bot check to cookie setup", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => {
    const original = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "fetch_metadata") {
        throw new Error(
          "ERROR: [youtube] dQw4w9WgXcQ: Sign in to confirm you're not a bot",
        );
      }
      return original(cmd, args);
    };
  });

  await page
    .getByLabel("Video, track or playlist URL")
    .fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await page.getByRole("button", { name: "Fetch" }).click();
  await page.getByRole("button", { name: "Set up cookies" }).click();

  await expect(page).toHaveURL(/\/settings\?focus=cookies/);
  await expect(
    page.getByLabel("Read cookies from a browser (optional)"),
  ).toBeFocused();
});

test("retries a failed lookup from its diagnosis", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => {
    const original = window.__TAURI_INTERNALS__.invoke;
    let failed = false;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "fetch_metadata" && !failed) {
        failed = true;
        throw new Error(
          "ERROR: [youtube] dQw4w9WgXcQ: Sign in to confirm you're not a bot",
        );
      }
      return original(cmd, args);
    };
  });

  await page
    .getByLabel("Video, track or playlist URL")
    .fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await page.getByRole("button", { name: "Fetch" }).click();
  await expect(
    page.getByText("YouTube is limiting this network"),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry" })).toHaveCount(1);
  await page.getByRole("button", { name: "Retry" }).click();

  await expect(
    page.getByRole("heading", { name: "Sample Video Title" }),
  ).toBeVisible();
});

test("opens the export guide when the browser store is locked", async ({
  page,
}) => {
  await page.goto("/");
  await page.evaluate(() => {
    const original = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "fetch_metadata") {
        throw new Error("ERROR: Could not copy Chrome cookie database");
      }
      return original(cmd, args);
    };
  });

  await page
    .getByLabel("Video, track or playlist URL")
    .fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await page.getByRole("button", { name: "Fetch" }).click();
  await page.getByRole("button", { name: "Set up cookies" }).click();

  await expect(page).toHaveURL(/\/settings\?focus=cookies&help=1/);
  await expect(
    page.getByText(/Install the open-source export extension/),
  ).toBeVisible();
});

test("pastes a link from anywhere on the page", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Video, track or playlist URL").blur();

  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData("text/plain", "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: data });
    document.body.dispatchEvent(event);
  });

  const input = page.getByLabel("Video, track or playlist URL");
  await expect(input).toHaveValue(
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  );
  await expect(input).toBeFocused();
});

test("pastes several links at once and queues them all", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Paste a link to begin.")).toBeVisible();
  // Let React finish attaching the window paste listener.
  await page.waitForTimeout(100);
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData(
      "text/plain",
      "https://www.youtube.com/watch?v=one https://www.youtube.com/watch?v=two https://www.youtube.com/watch?v=one",
    );
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: data });
    document.body.dispatchEvent(event);
  });

  const region = page.getByRole("region", { name: "Several links pasted" });
  await expect(region).toBeVisible();
  await expect(region.getByText("2 links pasted")).toBeVisible();
  await expect(
    region.getByText("https://www.youtube.com/watch?v=one"),
  ).toBeVisible();
  await expect(
    region.getByText("https://www.youtube.com/watch?v=two"),
  ).toBeVisible();
  await expect(page.getByLabel("Video, track or playlist URL")).toHaveValue("");

  await region.getByRole("button", { name: "Queue all" }).click();
  await expect(page).toHaveURL(/\/queue$/);
  await expect(page.getByText("Queued 2 links.")).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => window.__queueRequests?.map((r) => r.url)))
    .toEqual([
      "https://www.youtube.com/watch?v=one",
      "https://www.youtube.com/watch?v=two",
    ]);
  await expect
    .poll(() => page.evaluate(() => window.__downloads.length))
    .toBe(2);
});

test("watches the clipboard for links", async ({ page }) => {
  await page.addInitScript(() => {
    window.__clipboardText = "";
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: async () => window.__clipboardText ?? "",
        writeText: async () => undefined,
      },
    });
  });
  await page.goto("/");

  const watch = page.getByRole("button", { name: "Watch clipboard" });
  await expect(watch).toHaveAttribute("aria-pressed", "false");
  await watch.click();
  await expect(watch).toHaveAttribute("aria-pressed", "true");

  await page.evaluate(() => {
    window.__clipboardText = "https://www.youtube.com/watch?v=clip";
  });
  await expect(page.getByLabel("Video, track or playlist URL")).toHaveValue(
    "https://www.youtube.com/watch?v=clip",
  );
  await watch.click();
  await expect(watch).toHaveAttribute("aria-pressed", "false");
});

test("stops watching when clipboard access is denied", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: async () => {
          throw new Error("denied");
        },
        writeText: async () => undefined,
      },
    });
  });
  await page.goto("/");

  const watch = page.getByRole("button", { name: "Watch clipboard" });
  await watch.click();
  await expect(
    page.getByText(
      "Could not read the clipboard. Allow clipboard access or paste manually.",
    ),
  ).toBeVisible();
  await expect(watch).toHaveAttribute("aria-pressed", "false");
});

test("filters and range-selects a large playlist", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => {
    const original = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "fetch_metadata") {
        return {
          playlist: {
            id: "pl-large",
            title: "Road Trip",
            uploader: "Seed Channel",
            itemCount: 120,
            items: Array.from({ length: 120 }, (_, index) => ({
              id: `track-${index + 1}`,
              title: `Track ${index + 1}`,
              webpageUrl: `https://www.youtube.com/watch?v=track${index + 1}`,
              duration: 60,
              uploader: "Seed Channel",
              index: index + 1,
            })),
          },
        };
      }
      return original(cmd, args);
    };
  });

  await page
    .getByLabel("Video, track or playlist URL")
    .fill("https://www.youtube.com/playlist?list=PL123");
  await page.getByRole("button", { name: "Fetch" }).click();
  await expect(page.getByRole("heading", { name: "Road Trip" })).toBeVisible();
  await expect(page.getByText("120 videos")).toBeVisible();
  await expect(page.getByText("120 selected · 2:00:00 total")).toBeVisible();
  await page.getByRole("button", { name: "Clear selection" }).click();
  await expect(page.getByText("0 selected · 0:00 total")).toBeVisible();
  await expect(page.getByLabel("Select all")).toBeFocused();

  const checkboxes = page.locator(
    'input[type="checkbox"][aria-label^="Select Track"]',
  );
  await expect(checkboxes.first()).toBeVisible();
  expect(await checkboxes.count()).toBeLessThan(40);

  const filter = page.getByLabel("Filter by title");
  await filter.fill("Track 120");
  await expect(page.getByLabel("Select Track 120")).toBeVisible();
  await expect(checkboxes).toHaveCount(1);
  await page.getByLabel("Select Track 120").check();
  await expect(page.getByText("1 selected · 1:00 total")).toBeVisible();
  await page.getByRole("button", { name: "Clear selection" }).click();
  await expect(page.getByText("0 selected · 0:00 total")).toBeVisible();

  await page.getByRole("button", { name: "Clear filter" }).click();
  await expect(filter).toHaveValue("");
  await expect(filter).toBeFocused();
  await page
    .getByRole("checkbox", { name: "Select Track 1", exact: true })
    .check();
  await page
    .getByRole("checkbox", { name: "Select Track 5", exact: true })
    .click({ modifiers: ["Shift"] });
  await expect(page.getByText("5 selected · 5:00 total")).toBeVisible();

  await filter.fill("zzz");
  await expect(page.getByText("No videos match this filter.")).toBeVisible();
});

test("focuses the URL field with Ctrl+L and Ctrl+F", async ({ page }) => {
  await page.goto("/");
  const input = page.getByLabel("Video, track or playlist URL");
  await page.getByRole("heading", { name: "Download" }).click();

  await page.keyboard.press("Control+l");
  await expect(input).toBeFocused();
  await input.blur();
  await page.keyboard.press("Control+f");
  await expect(input).toBeFocused();
});

test("warns before queueing a link that is already in the queue", async ({
  page,
}) => {
  await installTauriMock(page, { queued: 1 });
  await page.addInitScript(() => {
    const existing = window.__downloads.find(
      (item) => item.title === "Queued 1",
    );
    if (existing) existing.url = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
  });
  await page.goto("/");
  await page
    .getByLabel("Video, track or playlist URL")
    .fill("https://youtu.be/dQw4w9WgXcQ?si=share");
  await page.getByRole("button", { name: "Fetch" }).click();
  await expect(
    page.getByRole("heading", { name: "Sample Video Title" }),
  ).toBeVisible();

  await page.evaluate(() => {
    window.__mockMessageResponse = "Cancel";
  });
  await page.getByRole("button", { name: "Add to queue" }).click();
  await expect
    .poll(() => page.evaluate(() => window.__lastMessage?.message))
    .toBe("This link is already in the queue. Queue it anyway?");
  const prompt = await page.evaluate(() => window.__lastMessage);
  expect(prompt?.title).toBe("Already in your downloads");
  expect(prompt?.kind).toBe("warning");
  expect(prompt?.buttons).toEqual({
    OkCancelCustom: ["Queue anyway", "Cancel"],
  });
  await expect(page).toHaveURL(/\/$/);
  await expect
    .poll(() => page.evaluate(() => window.__queueRequests?.length ?? 0))
    .toBe(0);
  await expect(
    page.getByRole("heading", { name: "Sample Video Title" }),
  ).toBeVisible();

  await page.evaluate(() => {
    window.__mockMessageResponse = "Queue anyway";
  });
  await page.getByRole("button", { name: "Add to queue" }).click();
  await expect(page).toHaveURL(/\/queue$/);
  await expect
    .poll(() => page.evaluate(() => window.__queueRequests?.length ?? 0))
    .toBe(1);
  await expect
    .poll(() => page.evaluate(() => window.__downloads.length))
    .toBe(2);
});

test("skips or queues duplicate links when pasting several at once", async ({
  page,
}) => {
  await installTauriMock(page, { queued: 1 });
  await page.goto("/");
  await expect(page.getByText("Paste a link to begin.")).toBeVisible();
  await page.waitForTimeout(100);

  const pasteLinks = () =>
    page.evaluate(() => {
      const data = new DataTransfer();
      data.setData(
        "text/plain",
        "https://youtu.be/queued?si=share https://www.youtube.com/watch?v=fresh https://www.youtube.com/watch?v=queued",
      );
      const event = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", { value: data });
      document.body.dispatchEvent(event);
    });

  await pasteLinks();
  const region = page.getByRole("region", { name: "Several links pasted" });
  await expect(region.getByText("2 links pasted")).toBeVisible();
  await page.evaluate(() => {
    window.__mockMessageResponse = "Skip duplicates";
  });
  await region.getByRole("button", { name: "Queue all" }).click();
  await expect
    .poll(() => page.evaluate(() => window.__lastMessage?.message))
    .toBe("1 link is already in your queue or Library. Queue it anyway?");
  const prompt = await page.evaluate(() => window.__lastMessage);
  expect(prompt?.buttons).toEqual({
    OkCancelCustom: ["Queue anyway", "Skip duplicates"],
  });
  await expect(page).toHaveURL(/\/queue$/);
  await expect(page.getByText("Queued 1 link.")).toBeVisible();
  await expect(
    page.getByText(
      "Skipped 1 duplicate link already in your queue or Library.",
    ),
  ).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => window.__queueRequests?.map((r) => r.url)))
    .toEqual(["https://www.youtube.com/watch?v=fresh"]);
  await expect
    .poll(() => page.evaluate(() => window.__downloads.length))
    .toBe(2);

  await page.goto("/");
  await expect(page.getByText("Paste a link to begin.")).toBeVisible();
  await page.waitForTimeout(100);
  await page.evaluate(() => {
    window.__mockMessageResponse = "Queue anyway";
  });
  await pasteLinks();
  await page
    .getByRole("region", { name: "Several links pasted" })
    .getByRole("button", { name: "Queue all" })
    .click();
  await expect(page).toHaveURL(/\/queue$/);
  await expect(page.getByText("Queued 2 links.")).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => window.__queueRequests?.map((r) => r.url)))
    .toEqual([
      "https://youtu.be/queued?si=share",
      "https://www.youtube.com/watch?v=fresh",
    ]);
  await expect
    .poll(() => page.evaluate(() => window.__downloads.length))
    .toBe(3);
});

test("skips duplicate playlist selections unless the user queues them anyway", async ({
  page,
}) => {
  await installTauriMock(page, { queued: 1 });
  await page.goto("/");
  await expect(page.getByText("Paste a link to begin.")).toBeVisible();
  await page.evaluate(() => {
    const original = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "fetch_metadata") {
        return {
          playlist: {
            id: "pl-mixed",
            title: "Mixed Playlist",
            uploader: "Seed Channel",
            itemCount: 2,
            items: [
              {
                id: "new-track",
                title: "New Track",
                webpageUrl: "https://www.youtube.com/watch?v=fresh",
                duration: 60,
                uploader: "Seed Channel",
                index: 1,
              },
              {
                id: "old-track",
                title: "Already Queued Track",
                webpageUrl: "https://www.youtube.com/watch?v=queued",
                duration: 60,
                uploader: "Seed Channel",
                index: 2,
              },
            ],
          },
        };
      }
      return original(cmd, args);
    };
  });
  await page
    .getByLabel("Video, track or playlist URL")
    .fill("https://www.youtube.com/playlist?list=PL123");
  await page.getByRole("button", { name: "Fetch" }).click();
  await expect(
    page.getByRole("heading", { name: "Mixed Playlist" }),
  ).toBeVisible();
  await page.evaluate(() => {
    window.__mockMessageResponse = "Skip duplicates";
  });
  await page.getByRole("button", { name: "Download selected" }).click();
  await expect
    .poll(() => page.evaluate(() => window.__lastMessage?.message))
    .toBe(
      "1 selected video is already in your queue or Library. Queue it anyway?",
    );
  const prompt = await page.evaluate(() => window.__lastMessage);
  expect(prompt?.buttons).toEqual({
    OkCancelCustom: ["Queue anyway", "Skip duplicates"],
  });
  await expect(page).toHaveURL(/\/queue$/);
  await expect(page.getByText("Queued 1 videos.")).toBeVisible();
  await expect(
    page.getByText(/Mixed Playlist .*Skipped 1 duplicate link/),
  ).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => window.__queuePlaylistRequests?.length ?? 0),
    )
    .toBe(1);
  const playlistRequests = await page.evaluate(() =>
    window.__queuePlaylistRequests?.[0]?.items?.map((item) => item.url),
  );
  expect(playlistRequests).toEqual(["https://www.youtube.com/watch?v=fresh"]);
  await expect
    .poll(() => page.evaluate(() => window.__downloads.length))
    .toBe(2);
});
