import { expect, test } from "@playwright/test";
import { installTauriMock } from "./fixtures";

test.beforeEach(async ({ page }) => {
  await installTauriMock(page);
});

test("shows an empty state when nothing is queued", async ({ page }) => {
  await page.goto("/queue");
  await expect(page.getByRole("heading", { name: "Queue" })).toBeVisible();
  await expect(page.getByText(/No downloads yet/)).toBeVisible();
});

test("leads from the empty state to the download form", async ({ page }) => {
  await page.goto("/queue");

  await page.getByRole("button", { name: "Add a download" }).click();

  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { name: "Download" })).toBeVisible();
});

test("emits a completion event and lists the file in the library", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByLabel("Video, track or playlist URL")
    .fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await page.getByRole("button", { name: "Fetch" }).click();
  await page.getByRole("button", { name: "Add to queue" }).click();
  await expect(page).toHaveURL(/\/queue$/);

  const itemId = await page.evaluate(() => window.__downloads[0]?.id);
  await page.evaluate((id) => {
    window.__emit({
      type: "completed",
      data: { id, outputPath: "C:\\Downloads\\Sample.mp4" },
    });
  }, itemId);

  await expect(
    page.getByTestId("queue-row").getByText("Completed", { exact: true }),
  ).toBeVisible();

  await page.getByRole("link", { name: "Library" }).click();
  await expect(page).toHaveURL(/\/library$/);
  await expect(
    page.getByRole("heading", { name: "Sample Video Title" }),
  ).toBeVisible();
  await expect(page.getByText(/1 downloaded file/)).toBeVisible();
});

test("pauses, resumes and stops every download at once", async ({ page }) => {
  await installTauriMock(page, { queued: 3 });
  await page.goto("/queue");

  await expect(page.getByText("3 active · 0 finished")).toBeVisible();
  await expect(page.getByText("Queued", { exact: true })).toHaveCount(3);

  await page.getByRole("button", { name: "Pause all" }).click();
  await expect(page.getByText("Paused", { exact: true })).toHaveCount(3);

  await page.getByRole("button", { name: "Resume all" }).click();
  await expect(page.getByText("Queued", { exact: true })).toHaveCount(3);

  await page.getByRole("button", { name: "Stop all" }).click();
  await expect(page.getByText("Cancelled", { exact: true })).toHaveCount(3);
  await expect(page.getByText("0 active · 3 finished")).toBeVisible();
});

test("pauses only the selected downloads", async ({ page }) => {
  await installTauriMock(page, { queued: 3 });
  await page.goto("/queue");

  await page.getByLabel("Select Queued 1").check();
  await page.getByLabel("Select Queued 2").check();
  await expect(page.getByText("2 selected")).toBeVisible();

  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(page.getByText("Paused", { exact: true })).toHaveCount(2);
  await expect(page.getByText("Queued", { exact: true })).toHaveCount(1);
});

test("keeps playlist order and puts the active download on top", async ({
  page,
}) => {
  await installTauriMock(page, { queuedPlaylist: 3 });
  await page.goto("/queue");

  const titles = page.locator('[data-testid="queue-row"] h3');
  await expect(titles).toHaveText([
    "Queued Track 1",
    "Queued Track 2",
    "Queued Track 3",
  ]);

  const id = await page.evaluate(
    () =>
      window.__downloads.find((item) => item.title === "Queued Track 2")?.id,
  );
  await page.evaluate(
    (itemId) =>
      window.__emit({
        type: "status",
        data: { id: itemId, status: "downloading" },
      }),
    id,
  );

  await expect(titles).toHaveText([
    "Queued Track 2",
    "Queued Track 1",
    "Queued Track 3",
  ]);
});

test("keeps a long history light by mounting only visible rows", async ({
  page,
}) => {
  await installTauriMock(page, { completed: 300, queued: 2 });
  await page.goto("/queue");

  await expect(page.getByText(/300 finished/)).toBeVisible();
  // Virtualizing is what keeps this small; without it every finished file is
  // a card in the DOM and the page blocks for most of a second.
  const mounted = await page.locator('[data-testid="queue-row"]').count();
  expect(mounted).toBeGreaterThan(0);
  expect(mounted).toBeLessThan(40);

  // The end of the history is still reachable by scrolling.
  const scroller = page.locator("#main-scroll");
  await scroller.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect(
    page.getByRole("heading", { name: "Video 300", exact: true }),
  ).toBeVisible();
});

test("marks downloads that were interrupted by the last session", async ({
  page,
}) => {
  await installTauriMock(page, { interrupted: 2 });
  await page.goto("/queue");

  await expect(page.getByText("Interrupted", { exact: true })).toHaveCount(2);
  // The saved position is shown instead of a reset 0%.
  await expect(page.getByText("42%")).toHaveCount(2);
});

test("filters the queue by search and status", async ({ page }) => {
  await installTauriMock(page, { completed: 2, queued: 2 });
  await page.goto("/queue");
  await expect(page.getByTestId("queue-row")).toHaveCount(4);

  const search = page.getByLabel("Search title, channel or playlist");
  await page.getByRole("heading", { name: "Queue", exact: true }).click();
  await page.keyboard.press("Control+f");
  await expect(search).toBeFocused();

  await search.fill("Video 2");
  await expect(page.getByTestId("queue-row")).toHaveCount(1);
  await expect(page.getByText("Video 2", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Completed" }).click();
  await expect(page.getByTestId("queue-row")).toHaveCount(1);
  await page.getByRole("button", { name: "Active" }).click();
  await expect(page.getByText("No matching downloads")).toBeVisible();

  await page.getByRole("button", { name: "Clear search and filters" }).click();
  await expect(search).toHaveValue("");
  await expect(
    page.getByRole("button", { name: "All", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("queue-row")).toHaveCount(4);

  await search.fill("Seed Channel");
  await expect(page.getByTestId("queue-row")).toHaveCount(4);
});

test("groups finished downloads by day", async ({ page }) => {
  await installTauriMock(page, { completed: 2 });
  await page.addInitScript(() => {
    const now = new Date();
    const yesterday = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - 1,
      12,
    );
    const todayItem = window.__downloads.find(
      (item) => item.title === "Video 1",
    );
    const yesterdayItem = window.__downloads.find(
      (item) => item.title === "Video 2",
    );
    if (todayItem) todayItem.updatedAt = now.toISOString();
    if (yesterdayItem) yesterdayItem.updatedAt = yesterday.toISOString();
  });
  await page.goto("/queue");

  await expect
    .poll(() => page.getByRole("heading", { level: 2 }).allTextContents())
    .toEqual(["History"]);
  await expect
    .poll(() => page.getByRole("heading", { level: 3 }).allTextContents())
    .toEqual(["Today", "Yesterday"]);
});

test("describes active and finished downloads in a logical heading outline", async ({
  page,
}) => {
  await installTauriMock(page, { completed: 1, queued: 1 });
  await page.goto("/queue");

  const active = page.getByTestId("queue-row").filter({ hasText: "Queued 1" });
  const finished = page.getByTestId("queue-row").filter({ hasText: "Video 1" });
  await expect(active.getByRole("heading", { level: 3 })).toHaveText(
    "Queued 1",
  );
  await expect(finished.getByRole("heading", { level: 4 })).toHaveText(
    "Video 1",
  );

  await expect
    .poll(() => page.getByRole("heading", { level: 2 }).allTextContents())
    .toEqual(["Active", "History"]);
  await expect(
    page.getByRole("heading", { level: 3, name: "Queued 1" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 3, name: "Queued 1" }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { level: 3 })).toHaveCount(2);
  await expect(
    page.getByRole("heading", { level: 4, name: "Video 1" }),
  ).toBeVisible();
});

test("shows overall progress for active downloads", async ({ page }) => {
  await installTauriMock(page, { queued: 2 });
  await page.goto("/queue");
  const id = await page.evaluate(
    () => window.__downloads.find((item) => item.title === "Queued 1")?.id,
  );
  await page.evaluate((itemId) => {
    window.__emit({
      type: "status",
      data: { id: itemId, status: "downloading" },
    });
    window.__emit({
      type: "progress",
      data: {
        id: itemId,
        fraction: 50,
        speed: 100_000,
        eta: 5,
        downloaded: 500_000,
        total: 1_000_000,
      },
    });
  }, id);

  const overall = page.getByRole("progressbar", { name: "Overall progress" });
  await expect(overall).toHaveAttribute("aria-valuenow", "25");
  await expect(page.getByText("25.0%")).toBeVisible();
  await expect(
    page
      .getByTestId("queue-row")
      .getByRole("progressbar", { name: "Queued 1" }),
  ).toHaveAttribute("aria-valuenow", "50");
});

test("counts finished files in the overall queue progress", async ({
  page,
}) => {
  await installTauriMock(page, { queued: 2 });
  await page.goto("/queue");
  const ids = await page.evaluate(() =>
    window.__downloads
      .filter((item) => (item.title ?? "").startsWith("Queued"))
      .map((item) => item.id),
  );
  const [first, second] = ids;
  await page.evaluate(
    ([doneId, liveId]) => {
      window.__emit({
        type: "status",
        data: { id: doneId, status: "downloading" },
      });
      window.__emit({
        type: "completed",
        data: { id: doneId, outputPath: "C:\\Downloads\\Queued 1.mp4" },
      });
      window.__emit({
        type: "status",
        data: { id: liveId, status: "downloading" },
      });
      window.__emit({
        type: "progress",
        data: {
          id: liveId,
          fraction: 50,
          speed: 100_000,
          eta: 5,
          downloaded: 500_000,
          total: 1_000_000,
        },
      });
    },
    [first, second],
  );

  const overall = page.getByRole("progressbar", { name: "Overall progress" });
  // One finished file (100%) and one half done (50%) out of two = 75%.
  await expect(overall).toHaveAttribute("aria-valuenow", "75");
  await expect(page.getByText("75.0%")).toBeVisible();
  await expect(page.getByText("1 of 2 files")).toBeVisible();
});

test("removes a history row only after the undo window", async ({ page }) => {
  await installTauriMock(page, { completed: 1 });
  await page.goto("/queue");
  const row = page.getByTestId("queue-row");
  await expect(row).toHaveCount(1);

  await row.getByRole("button", { name: "More actions for Video 1" }).click();
  await page.getByRole("menuitem", { name: "Remove" }).click();
  await expect(row).toHaveCount(0);
  await expect(page.getByText("Removed “Video 1”.")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(row).toHaveCount(1);
  expect(await page.evaluate(() => window.__downloads.length)).toBe(1);

  await row.getByRole("button", { name: "More actions for Video 1" }).click();
  await page.getByRole("menuitem", { name: "Remove" }).click();
  await expect(row).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => window.__downloads.length), {
      timeout: 8000,
    })
    .toBe(0);
});

test("confirms stopping active downloads and reports bulk actions", async ({
  page,
}) => {
  await installTauriMock(page, { queued: 2 });
  await page.goto("/queue");

  await page.getByRole("button", { name: "Pause all" }).click();
  await expect(page.getByText("Paused 2 downloads.")).toBeVisible();
  await page.getByRole("button", { name: "Resume all" }).click();
  await expect(page.getByText("Resumed 2 downloads.")).toBeVisible();
  await page.getByRole("button", { name: "Stop all" }).click();

  const prompt = await page.evaluate(() => window.__lastMessage);
  expect(prompt?.message).toBe(
    "Stop 2 downloads? Finished files are kept and partial downloads can be resumed later.",
  );
  await expect(page.getByText("Stopped 2 downloads.")).toBeVisible();
  await expect(page.getByText("0 active · 2 finished")).toBeVisible();
});

test("offers row actions from the right-click menu and row menu", async ({
  page,
}) => {
  await installTauriMock(page, { completed: 1 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          window.__copied = text;
        },
      },
    });
  });
  await page.goto("/queue");
  const row = page.getByTestId("queue-row");

  await row.click({ button: "right" });
  const menu = page.getByRole("menu", {
    name: "More actions for Video 1",
  });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Open file" })).toBeVisible();
  await expect(
    menu.getByRole("menuitem", { name: "Reveal in folder" }),
  ).toBeVisible();
  await menu.getByRole("menuitem", { name: "Copy link" }).click();
  await expect(page.getByText("Copied to clipboard.")).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => window.__copied))
    .toBe("https://www.youtube.com/watch?v=seed");
  await expect(menu).toHaveCount(0);

  await row.getByRole("button", { name: "More actions for Video 1" }).click();
  await page.getByRole("menuitem", { name: "Open file" }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { __openedPaths?: string[] }).__openedPaths,
      ),
    )
    .toContain("C:\\Downloads\\Video 1.mp4");

  await row.click({ button: "right" });
  await expect(
    page.getByRole("menu", { name: "More actions for Video 1" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("menu", { name: "More actions for Video 1" }),
  ).toHaveCount(0);
});

test("navigates the row menu with the keyboard and restores focus", async ({
  page,
}) => {
  await installTauriMock(page, { completed: 1 });
  await page.goto("/queue");

  const trigger = page.getByRole("button", {
    name: "More actions for Video 1",
  });
  await trigger.focus();
  await page.keyboard.press("Enter");

  const menu = page.getByRole("menu", {
    name: "More actions for Video 1",
  });
  const items = menu.getByRole("menuitem");
  await expect(menu).toBeVisible();
  await expect(items.first()).toBeFocused();

  await page.keyboard.press("ArrowDown");
  await expect(items.nth(1)).toBeFocused();
  await page.keyboard.press("End");
  await expect(items.last()).toBeFocused();
  await page.keyboard.press("Home");
  await expect(items.first()).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(items.last()).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(menu).toBeVisible();
  await expect(items.first()).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(menu).toHaveCount(0);
  await expect(trigger).not.toBeFocused();
});

test("flips a bottom row menu above its trigger and keeps it on screen", async ({
  page,
}) => {
  await installTauriMock(page, { completed: 8 });
  await page.setViewportSize({ width: 1120, height: 500 });
  await page.goto("/queue");

  await expect(page.getByTestId("queue-row")).not.toHaveCount(0);
  const scroller = page.locator("#main-scroll");
  await scroller.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  const row = page.getByTestId("queue-row").filter({ hasText: "Video 8" });
  const trigger = row.getByRole("button", {
    name: "More actions for Video 8",
  });
  await expect(trigger).toBeVisible();
  await page.waitForTimeout(400);
  await trigger.click();

  const menu = page.getByRole("menu", {
    name: "More actions for Video 8",
  });
  await expect(menu).toBeVisible();
  const boxes = await page.evaluate(() => {
    const menuElement = document.querySelector<HTMLElement>('[role="menu"]');
    const triggerElement = document.querySelector<HTMLElement>(
      'button[aria-label="More actions for Video 8"]',
    );
    if (!menuElement || !triggerElement) return null;
    const menuRect = menuElement.getBoundingClientRect();
    const triggerRect = triggerElement.getBoundingClientRect();
    return {
      menuTop: menuRect.top,
      menuBottom: menuRect.bottom,
      menuLeft: menuRect.left,
      menuRight: menuRect.right,
      triggerTop: triggerRect.top,
      viewportHeight: window.innerHeight,
      viewportWidth: window.innerWidth,
      firstItemTop: menuElement
        .querySelector<HTMLElement>('[role="menuitem"]')
        ?.getBoundingClientRect().top,
    };
  });
  expect(boxes).not.toBeNull();
  if (!boxes) return;
  expect(boxes.menuBottom).toBeLessThanOrEqual(boxes.triggerTop + 1);
  expect(boxes.menuTop).toBeGreaterThanOrEqual(0);
  expect(boxes.menuBottom).toBeLessThanOrEqual(boxes.viewportHeight);
  expect(boxes.menuLeft).toBeGreaterThanOrEqual(0);
  expect(boxes.menuRight).toBeLessThanOrEqual(boxes.viewportWidth);
  expect(boxes.firstItemTop).toBeGreaterThanOrEqual(0);

  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await menu.getByRole("menuitem", { name: "Open file" }).click();
  await expect(menu).toHaveCount(0);
});

test("moves a queued row to the front from the row and context menus", async ({
  page,
}) => {
  await installTauriMock(page, { queuedPlaylist: 3 });
  await page.goto("/queue");
  const titles = page.locator('[data-testid="queue-row"] h3');
  await expect(titles).toHaveText([
    "Queued Track 1",
    "Queued Track 2",
    "Queued Track 3",
  ]);

  const third = page
    .getByTestId("queue-row")
    .filter({ hasText: "Queued Track 3" });
  await third
    .getByRole("button", { name: "More actions for Queued Track 3" })
    .click();
  await page.getByRole("menuitem", { name: "Download next" }).click();
  await expect(
    page.getByText("“Queued Track 3” will download next."),
  ).toBeVisible();
  await expect(titles).toHaveText([
    "Queued Track 3",
    "Queued Track 1",
    "Queued Track 2",
  ]);

  const second = page
    .getByTestId("queue-row")
    .filter({ hasText: "Queued Track 2" });
  await second.click({ button: "right" });
  await page
    .getByRole("menu", { name: "More actions for Queued Track 2" })
    .getByRole("menuitem", { name: "Download next" })
    .click();
  await expect(
    page.getByText("“Queued Track 2” will download next."),
  ).toBeVisible();
  await expect(titles).toHaveText([
    "Queued Track 2",
    "Queued Track 3",
    "Queued Track 1",
  ]);
});

test("offers Download next only for queued rows", async ({ page }) => {
  await installTauriMock(page, { completed: 1, queued: 1 });
  await page.goto("/queue");

  await page.getByRole("button", { name: "More actions for Video 1" }).click();
  await expect(
    page.getByRole("menuitem", { name: "Download next" }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");

  const id = await page.evaluate(
    () => window.__downloads.find((item) => item.title === "Queued 1")?.id,
  );
  await page.evaluate((itemId) => {
    window.__emit({
      type: "status",
      data: { id: itemId, status: "downloading" },
    });
  }, id);
  await page.getByRole("button", { name: "More actions for Queued 1" }).click();
  await expect(
    page.getByRole("menuitem", { name: "Download next" }),
  ).toHaveCount(0);
});

test("keeps queue order and reports when Download next fails", async ({
  page,
}) => {
  await installTauriMock(page, { queuedPlaylist: 3 });
  await page.goto("/queue");
  const titles = page.locator('[data-testid="queue-row"] h3');
  await page.evaluate(() => {
    window.__mockPrioritizeError = true;
  });

  const third = page
    .getByTestId("queue-row")
    .filter({ hasText: "Queued Track 3" });
  await third
    .getByRole("button", { name: "More actions for Queued Track 3" })
    .click();
  await page.getByRole("menuitem", { name: "Download next" }).click();

  await expect(
    page.getByText(
      "Could not move “Queued Track 3” to the front of the queue.",
    ),
  ).toBeVisible();
  await expect(titles).toHaveText([
    "Queued Track 1",
    "Queued Track 2",
    "Queued Track 3",
  ]);
});

test("retries a cookie failure after fixing it from its diagnosis", async ({
  page,
}) => {
  await installTauriMock(page, { failed: 1 });
  await page.addInitScript(() => {
    const item = window.__downloads.find((entry) => entry.title === "Failed 1");
    if (!item) return;
    item.error =
      "ERROR: 'C:\\\\Users\\\\me\\\\cookies.txt' does not look like a Netscape format cookies file";
    item.rawLog = "";
  });
  await page.goto("/queue");

  await page.getByRole("button", { name: "Failed", exact: true }).click();
  await expect(page.getByText("Could not read cookies")).toBeVisible();
  await page.getByRole("button", { name: "Retry", exact: true }).click();

  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.__downloads.find((entry) => entry.title === "Failed 1")
            ?.status,
      ),
    )
    .toBe("queued");
});

test("retries selected failed downloads with the bulk resume button", async ({
  page,
}) => {
  await installTauriMock(page, { failed: 2 });
  await page.goto("/queue");

  await page.getByRole("button", { name: "Failed", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Retry Failed 1", exact: true }),
  ).toBeVisible();
  await page.getByLabel("Select Failed 1").check();
  await page.getByLabel("Select Failed 2").check();
  await page
    .getByRole("group", { name: "Bulk actions" })
    .getByRole("button", { name: "Retry", exact: true })
    .click();

  await expect(page.getByText("Retrying 2 downloads.")).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.__downloads
          .filter((item) => (item.title ?? "").startsWith("Failed"))
          .map((item) => item.status),
      ),
    )
    .toEqual(["queued", "queued"]);
});

test("groups failures and retries only recoverable ones", async ({ page }) => {
  await installTauriMock(page, { failed: 4 });
  await page.addInitScript(() => {
    const setFailure = (title: string, error: string) => {
      const item = window.__downloads.find((entry) => entry.title === title);
      if (!item) return;
      item.error = error;
      item.rawLog = error;
    };
    setFailure(
      "Failed 1",
      "ERROR: [youtube] a: This content isn't available, try again later. The current session has been rate-limited by YouTube for up to an hour.",
    );
    setFailure(
      "Failed 2",
      "ERROR: [youtube] b: Sign in to confirm your age. This video may be inappropriate for some users.",
    );
    setFailure(
      "Failed 3",
      "ERROR: [youtube] c: Video unavailable. This video has not been made available",
    );
    setFailure("Failed 4", "ERROR: read timed out");
  });
  await page.goto("/queue");

  await page.getByRole("button", { name: "Failed", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Recoverable (2)" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Needs cookies or settings (1)" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Unavailable or removed (1)" }),
  ).toBeVisible();

  const retry = page.getByRole("button", { name: "Retry recoverable (2)" });
  await expect(retry).toBeVisible();
  await retry.click();
  await expect(page.getByText("Retrying 2 downloads.")).toBeVisible();

  const statuses = await page.evaluate(() =>
    Object.fromEntries(
      window.__downloads.map((item) => [item.title, item.status]),
    ),
  );
  expect(statuses).toEqual({
    "Failed 1": "queued",
    "Failed 2": "failed",
    "Failed 3": "failed",
    "Failed 4": "queued",
  });
  await expect(
    page.getByRole("button", { name: "Retry recoverable (0)" }),
  ).toBeDisabled();
});

test("retries only needs-action failures after settings change", async ({
  page,
}) => {
  await installTauriMock(page, { failed: 4 });
  await page.addInitScript(() => {
    const setFailure = (title: string, error: string) => {
      const item = window.__downloads.find((entry) => entry.title === title);
      if (!item) return;
      item.error = error;
      item.rawLog = error;
    };
    setFailure(
      "Failed 1",
      "ERROR: [youtube] a: This content isn't available, try again later. The current session has been rate-limited by YouTube for up to an hour.",
    );
    setFailure(
      "Failed 2",
      "ERROR: [youtube] b: Sign in to confirm your age. This video may be inappropriate for some users.",
    );
    setFailure(
      "Failed 3",
      "ERROR: [youtube] c: Video unavailable. This video has not been made available",
    );
    setFailure(
      "Failed 4",
      "ERROR: [youtube] d: Private video. Sign in if you've been granted access to this video",
    );
  });
  await page.goto("/queue?status=failed");

  await expect(
    page.getByRole("heading", { name: "Recoverable (1)" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Needs cookies or settings (2)" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Unavailable or removed (1)" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Retry needs action (2)" }).click();
  await expect(page.getByText("Retrying 2 downloads.")).toBeVisible();

  const statuses = await page.evaluate(() =>
    Object.fromEntries(
      window.__downloads.map((item) => [item.title, item.status]),
    ),
  );
  expect(statuses).toEqual({
    "Failed 1": "failed",
    "Failed 2": "queued",
    "Failed 3": "failed",
    "Failed 4": "queued",
  });
  await expect(
    page.getByRole("button", { name: "Retry needs action (0)" }),
  ).toBeDisabled();
});

test("removes only unavailable failures with confirmation and undo", async ({
  page,
}) => {
  await installTauriMock(page, { failed: 4 });
  await page.addInitScript(() => {
    const setFailure = (title: string, error: string) => {
      const item = window.__downloads.find((entry) => entry.title === title);
      if (!item) return;
      item.error = error;
      item.rawLog = error;
    };
    setFailure(
      "Failed 1",
      "ERROR: [youtube] a: The current session has been rate-limited by YouTube for up to an hour.",
    );
    setFailure(
      "Failed 2",
      "ERROR: [youtube] b: Video unavailable. This video is not available",
    );
    setFailure(
      "Failed 3",
      "ERROR: [youtube] c: Video unavailable. This video has been removed by the uploader",
    );
    setFailure(
      "Failed 4",
      "ERROR: [youtube] d: Sign in to confirm your age. This video may be inappropriate for some users.",
    );
  });
  await page.goto("/queue?status=failed");

  const cleanup = page.getByRole("button", { name: "Remove unavailable (2)" });
  await expect(cleanup).toBeVisible();
  await cleanup.click();
  const prompt = await page.evaluate(() => window.__lastMessage);
  expect(prompt?.title).toBe("Remove unavailable");
  expect(prompt?.message).toBe(
    "Remove 2 unavailable or removed failures from the list? Other failures are kept.",
  );

  await expect(
    page.getByText("Removed 2 unavailable failures.").last(),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Queue", level: 1 }),
  ).toBeFocused();
  await expect(page.getByTestId("queue-row")).toHaveCount(2);
  await expect(
    page.getByTestId("queue-row").filter({ hasText: "Failed 2" }),
  ).toHaveCount(0);
  await expect(
    page.getByTestId("queue-row").filter({ hasText: "Failed 3" }),
  ).toHaveCount(0);
  await expect(
    page.getByTestId("queue-row").filter({ hasText: "Failed 1" }),
  ).toBeVisible();
  await expect(
    page.getByTestId("queue-row").filter({ hasText: "Failed 4" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Remove unavailable (2)" }),
  ).toHaveCount(0);
  expect(await page.evaluate(() => window.__downloads.length)).toBe(4);

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByTestId("queue-row")).toHaveCount(4);
  await expect(
    page.getByRole("button", { name: "Remove unavailable (2)" }),
  ).toBeVisible();
  expect(await page.evaluate(() => window.__downloads.length)).toBe(4);

  await page.getByRole("button", { name: "Remove unavailable (2)" }).click();
  await expect(
    page.getByText("Removed 2 unavailable failures.").last(),
  ).toBeVisible();
  await expect
    .poll(
      () =>
        page.evaluate(() =>
          window.__downloads.map((item) => item.title).sort(),
        ),
      { timeout: 9000 },
    )
    .toEqual(["Failed 1", "Failed 4"]);
});

test("keeps unavailable failures when cleanup is cancelled or fails", async ({
  page,
}) => {
  await installTauriMock(page, { failed: 2 });
  await page.addInitScript(() => {
    for (const item of window.__downloads) {
      item.error =
        "ERROR: [youtube] abc: Video unavailable. This video is not available";
      item.rawLog = item.error;
    }
  });
  await page.goto("/queue?status=failed");

  const cleanup = page.getByRole("button", { name: "Remove unavailable (2)" });
  await page.evaluate(() => {
    window.__mockMessageResponse = "Cancel";
  });
  await cleanup.click();
  await expect(page.getByTestId("queue-row")).toHaveCount(2);
  await expect(cleanup).toBeFocused();
  expect(await page.evaluate(() => window.__downloads.length)).toBe(2);

  await page.evaluate(() => {
    window.__mockMessageResponse = "Ok";
    const original = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "remove_download") throw new Error("disk locked");
      return original(cmd, args);
    };
  });
  await cleanup.click();
  await expect(page.getByTestId("queue-row")).toHaveCount(0);
  await expect
    .poll(() => page.getByTestId("queue-row").count(), { timeout: 9000 })
    .toBe(2);
  await expect(
    page.getByText("Could not update the selected downloads."),
  ).toBeVisible();
  expect(await page.evaluate(() => window.__downloads.length)).toBe(2);
  await expect(
    page.getByRole("button", { name: "Remove unavailable (2)" }),
  ).toBeVisible();
});

test("copies a grouped failure report for support", async ({ page }) => {
  await installTauriMock(page, { failed: 4 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          (
            window as unknown as { __copiedFailureReport?: string }
          ).__copiedFailureReport = text;
        },
      },
    });
    const setFailure = (title: string, error: string, url: string) => {
      const item = window.__downloads.find((entry) => entry.title === title);
      if (!item) return;
      item.url = url;
      item.error = error;
      item.rawLog = error;
    };
    setFailure(
      "Failed 1",
      "ERROR: [youtube] a: This content isn't available, try again later. The current session has been rate-limited by YouTube for up to an hour.",
      "https://www.youtube.com/watch?v=rate",
    );
    setFailure(
      "Failed 2",
      "ERROR: [youtube] b: Sign in to confirm your age. This video may be inappropriate for some users.",
      "https://www.youtube.com/watch?v=age",
    );
    setFailure(
      "Failed 3",
      "ERROR: [youtube] c: Video unavailable. This video has not been made available",
      "https://www.youtube.com/watch?v=removed",
    );
    setFailure(
      "Failed 4",
      "ERROR: [youtube] d: Private video. Sign in if you've been granted access to this video",
      "https://www.youtube.com/watch?v=private",
    );
  });
  await page.goto("/queue?status=failed");

  const reportButton = page.getByRole("button", {
    name: "Copy failed report (4)",
  });
  await expect(reportButton).toBeVisible();
  await reportButton.focus();
  await page.keyboard.press("Enter");

  await expect(
    page.getByText("Failure report copied. Review before sharing."),
  ).toBeVisible();
  const copied = await page.evaluate(
    () =>
      (window as unknown as { __copiedFailureReport?: string })
        .__copiedFailureReport,
  );
  expect(copied).toContain("# Media Downloader failed downloads");
  expect(copied).toContain(
    "- Total: 4 (recoverable: 1, needs action: 2, unavailable or removed: 1)",
  );
  expect(copied).toContain("## Recoverable (1)");
  expect(copied).toContain("## Needs cookies or settings (2)");
  expect(copied).toContain("## Unavailable or removed (1)");
  expect(copied).toContain(
    "1. Failed 2\n   - URL: https://www.youtube.com/watch?v=age\n   - Diagnosis: age_restricted",
  );
  expect(copied).toContain(
    "2. Failed 4\n   - URL: https://www.youtube.com/watch?v=private\n   - Diagnosis: private",
  );
  expect(copied).toContain(
    "1. Failed 1\n   - URL: https://www.youtube.com/watch?v=rate\n   - Diagnosis: rate_limited",
  );
  expect(copied).toContain(
    "1. Failed 3\n   - URL: https://www.youtube.com/watch?v=removed\n   - Diagnosis: unavailable",
  );
  expect(copied).toContain(
    "_Review before sharing: titles, links and error messages can contain personal data._",
  );
});

test("reorders queued rows with Move up and Move down from both menus", async ({
  page,
}) => {
  await installTauriMock(page, { queuedPlaylist: 3 });
  await page.goto("/queue");
  const titles = page.locator('[data-testid="queue-row"] h3');
  await expect(titles).toHaveText([
    "Queued Track 1",
    "Queued Track 2",
    "Queued Track 3",
  ]);

  await page
    .getByRole("button", { name: "More actions for Queued Track 1" })
    .click();
  const firstMenu = page.getByRole("menu", {
    name: "More actions for Queued Track 1",
  });
  await expect(
    firstMenu.getByRole("menuitem", { name: "Move up" }),
  ).toBeDisabled();
  await expect(
    firstMenu.getByRole("menuitem", { name: "Move down" }),
  ).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(firstMenu).toHaveCount(0);

  await page
    .getByRole("button", { name: "More actions for Queued Track 3" })
    .click();
  const lastMenu = page.getByRole("menu", {
    name: "More actions for Queued Track 3",
  });
  await expect(
    lastMenu.getByRole("menuitem", { name: "Move up" }),
  ).toBeEnabled();
  await expect(
    lastMenu.getByRole("menuitem", { name: "Move down" }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");

  await page
    .getByRole("button", { name: "More actions for Queued Track 2" })
    .click();
  await page.getByRole("menuitem", { name: "Move up" }).click();
  await expect(
    page.getByText("Moved \u201cQueued Track 2\u201d to position 1 of 3."),
  ).toBeVisible();
  await expect(titles).toHaveText([
    "Queued Track 2",
    "Queued Track 1",
    "Queued Track 3",
  ]);
  await expect
    .poll(() =>
      page.evaluate(() =>
        Object.fromEntries(
          window.__downloads.map((item) => [item.title, item.queuePriority]),
        ),
      ),
    )
    .toEqual({
      "Queued Track 1": 2,
      "Queued Track 2": 3,
      "Queued Track 3": 1,
    });

  await page
    .getByTestId("queue-row")
    .filter({ hasText: "Queued Track 2" })
    .click({ button: "right" });
  const contextMenu = page.getByRole("menu", {
    name: "More actions for Queued Track 2",
  });
  await expect(
    contextMenu.getByRole("menuitem", { name: "Move up" }),
  ).toBeDisabled();
  await expect(
    contextMenu.getByRole("menuitem", { name: "Move down" }),
  ).toBeEnabled();
  await contextMenu.getByRole("menuitem", { name: "Move down" }).click();
  await expect(
    page.getByText("Moved \u201cQueued Track 2\u201d to position 2 of 3."),
  ).toBeVisible();
  await expect(titles).toHaveText([
    "Queued Track 1",
    "Queued Track 2",
    "Queued Track 3",
  ]);
  await expect
    .poll(() =>
      page.evaluate(() =>
        Object.fromEntries(
          window.__downloads.map((item) => [item.title, item.queuePriority]),
        ),
      ),
    )
    .toEqual({
      "Queued Track 1": 3,
      "Queued Track 2": 2,
      "Queued Track 3": 1,
    });
  const requests = await page.evaluate(() => window.__reorderRequests ?? []);
  expect(requests).toHaveLength(2);
  expect(requests[0]).toHaveLength(3);
});

test("reorders queued rows by dragging one row handle onto another row", async ({
  page,
}) => {
  await installTauriMock(page, { queuedPlaylist: 3 });
  await page.goto("/queue");
  const titles = page.locator('[data-testid="queue-row"] h3');
  await expect(titles).toHaveText([
    "Queued Track 1",
    "Queued Track 2",
    "Queued Track 3",
  ]);
  const handles = page.getByTestId("queue-drag-handle");
  await expect(handles).toHaveCount(3);

  await handles.nth(2).dragTo(page.getByTestId("queue-row").first());
  await expect(
    page.getByText("Moved \u201cQueued Track 3\u201d to position 1 of 3."),
  ).toBeVisible();
  await expect(titles).toHaveText([
    "Queued Track 3",
    "Queued Track 1",
    "Queued Track 2",
  ]);
  await expect
    .poll(() => page.evaluate(() => window.__reorderRequests?.length ?? 0))
    .toBe(1);
});

test("keeps queue order and reports when reordering fails", async ({
  page,
}) => {
  await installTauriMock(page, { queuedPlaylist: 3 });
  await page.goto("/queue");
  const titles = page.locator('[data-testid="queue-row"] h3');
  await expect(titles).toHaveText([
    "Queued Track 1",
    "Queued Track 2",
    "Queued Track 3",
  ]);
  await page.evaluate(() => {
    window.__mockReorderError = true;
  });

  await page
    .getByRole("button", { name: "More actions for Queued Track 3" })
    .click();
  await page.getByRole("menuitem", { name: "Move up" }).click();
  await expect(
    page.getByText("Could not move \u201cQueued Track 3\u201d."),
  ).toBeVisible();
  await expect(page.getByText("Could not reorder the queue")).toBeVisible();
  await expect(titles).toHaveText([
    "Queued Track 1",
    "Queued Track 2",
    "Queued Track 3",
  ]);
  const requests = await page.evaluate(() => window.__reorderRequests ?? []);
  expect(requests).toHaveLength(1);
});
