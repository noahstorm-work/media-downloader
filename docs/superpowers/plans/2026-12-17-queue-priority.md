# Queue Priority ("Download next") Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the user move any queued download to the front of the waiting list with **Download next**, persist the choice across restarts, and have the scheduler honor it.

**Architecture:** Add a `queue_priority` integer to downloads. A queued item gets `max(queued priorities) + 1`; the scheduler and the queue view both rank eligible queued items by priority (highest first), then by oldest `created_at`, with playlist order as the existing final tie-breaker. Running, paused, and finished rows are unaffected.

**Tech Stack:** Rust (Tauri command, SQLite via rusqlite), React + TypeScript + Zustand, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-17-queue-priority-design.md`

## Global Constraints

- Column: `queue_priority INTEGER NOT NULL DEFAULT 0`; JSON field: `queuePriority` (missing payloads read as `0`).
- **Download next** sets the item's priority to the highest priority among queued items plus one. Missing or non-queued ids are rejected without changing anything.
- Scheduler and queue view rank eligible queued items by priority descending, then `created_at` ascending, then existing playlist order.
- YouTube cool-down/pacing and concurrency gates filter eligibility before ranking. Running downloads are never preempted.
- Menu label: `Download next`. Success toast: `“{{title}}” will download next.` Failure toast: `Could not move “{{title}}” to the front of the queue.` Use curly quotes in `en.json`.
- Show **Download next** only for `queued` rows, from both the row menu and the right-click menu. Preserve existing E2E selectors/copy and menu keyboard/ARIA patterns.
- Existing databases migrate in place; existing rows default to priority `0` and keep their order.

## Review Focus

- Existing queued rows migrate to priority `0` without changing order; new priorities round-trip through SQLite. Covered in Task 1.
- A new **Download next** ranks above previously prioritized rows; equal priorities keep the oldest row first. Covered in Task 2.
- A blocked or pacing-limited YouTube item never hides an eligible lower-priority item, and its wake time is preserved. Covered in Task 2.
- Priority never lifts a paused/finished row or preempts a running download. Covered in Tasks 3 and 4.
- A rejected **Download next** shows the failure toast and leaves the row order unchanged. Covered in Task 4.

---

### Task 1: Persist `queue_priority` in the model and database

**Files:**

- Modify: `src-tauri/src/models.rs` (`DownloadItem`)
- Modify: `src-tauri/src/db/mod.rs` (`COLUMNS`, `UPSERT_DOWNLOAD_SQL`, `write_download`, fresh schema, `migrate`, `row_to_item`, test `sample`)
- Modify: `src-tauri/src/engine/manager.rs` (`DownloadManager::new_item`)
- Test: `src-tauri/src/db/mod.rs` (`mod tests`)

**Interfaces:**

- Produces: `DownloadItem.queue_priority: i64` serialized as `queuePriority`, persisted by `Database::upsert_download` / `upsert_downloads` and loaded by `get_downloads`.

- [ ] **Step 1: Write the failing migration/round-trip test**

Add `queue_priority: 0` to the `sample()` helper and append this test to `db::tests`:

```rust
#[test]
fn adds_queue_priority_to_older_databases_and_round_trips_it() {
    let (db, path) = temp_db("priority-migrate");
    db.conn
        .lock()
        .unwrap()
        .execute("ALTER TABLE downloads DROP COLUMN queue_priority", [])
        .unwrap();
    db.conn
        .lock()
        .unwrap()
        .execute(
            "INSERT INTO downloads (id, url, status, progress, format_json, created_at, updated_at, raw_log)
             VALUES ('old', 'https://example.com/old', 'queued', 0, ?1,
                     '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', '')",
            params![serde_json::to_string(&FormatSelection::default()).unwrap()],
        )
        .unwrap();
    drop(db);

    let db = Database::open(&path).expect("reopen older database");
    let rows = db.get_downloads().unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].id, "old");
    assert_eq!(rows[0].queue_priority, 0);

    let mut prioritized = sample("next", DownloadStatus::Queued);
    prioritized.queue_priority = 4;
    db.upsert_download(&prioritized).unwrap();
    let stored = db
        .get_downloads()
        .unwrap()
        .into_iter()
        .find(|item| item.id == "next")
        .unwrap();
    assert_eq!(stored.queue_priority, 4);

    std::fs::remove_file(path).ok();
}
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm test:rust` (or the single lib test from a shell with the MSVC linker; on Windows set `MD_TEST_MANIFEST=1`).
Expected: FAIL to compile because `queue_priority` and the column do not exist.

- [ ] **Step 3: Add the field, schema, migration, and read/write paths**

- `models.rs`: add `#[serde(default)] pub queue_priority: i64,` to `DownloadItem` next to `interrupted`.
- `manager.rs`: initialize `queue_priority: 0` in `DownloadManager::new_item`.
- `db/mod.rs`:
  - Add `queue_priority` to `COLUMNS` (append it after `interrupted` so existing indices do not shift).
  - Add the column to the fresh `CREATE TABLE downloads` schema as `queue_priority INTEGER NOT NULL DEFAULT 0`.
  - After the `interrupted` `ensure_column` call in `migrate`, add:
    `ensure_column(&conn, "downloads", "queue_priority", "INTEGER NOT NULL DEFAULT 0")?;`
  - Add `queue_priority` to the `UPSERT_DOWNLOAD_SQL` column list, `?23` placeholder, `ON CONFLICT` update (`queue_priority=excluded.queue_priority`), and `write_download` params (last parameter).
  - In `row_to_item`, read `queue_priority: row.get(22)?,`.

- [ ] **Step 4: Run the test and format/clippy checks**

Run: `pnpm test:rust`
Expected: PASS (including the new migration test).
Run: `cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/models.rs src-tauri/src/db/mod.rs src-tauri/src/engine/manager.rs
git commit -m "Persist queue priority in SQLite"
```

---

### Task 2: Prioritize in the manager and honor priority in the scheduler

**Files:**

- Modify: `src-tauri/src/engine/manager.rs` (`DownloadManager`, `schedule`, tests)
- Modify: `src-tauri/src/commands/download.rs`
- Modify: `src-tauri/src/lib.rs` (command registration)
- Test: `src-tauri/src/engine/manager.rs` (new `queue_order_tests` module)

**Interfaces:**

- Consumes: `DownloadItem.queue_priority` from Task 1.
- Produces:
  - `DownloadManager::prioritize(self: &Arc<Self>, id: &str) -> anyhow::Result<DownloadItem>`
  - Tauri command `prioritize_download(manager: State<'_, Arc<DownloadManager>>, id: String) -> Result<DownloadItem, String>`
  - `fn next_queue_priority(queued: impl IntoIterator<Item = i64>) -> i64`
  - `fn choose_next<'a>(candidates: &'a [QueuedCandidate], now: Instant, backoff: &YoutubeBackoff, youtube_running: usize) -> (Option<&'a QueuedCandidate>, Option<Instant>)`
  - `struct QueuedCandidate { id: String, created_at: String, queue_priority: i64, youtube: bool }`

- [ ] **Step 1: Write failing scheduler-order tests**

Add a `#[cfg(test)] mod queue_order_tests` in `manager.rs`:

```rust
#[cfg(test)]
mod queue_order_tests {
    use std::time::{Duration, Instant};

    use super::{choose_next, next_queue_priority, QueuedCandidate, YoutubeBackoff};

    fn candidate(id: &str, priority: i64, created_at: &str, youtube: bool) -> QueuedCandidate {
        QueuedCandidate {
            id: id.to_string(),
            created_at: created_at.to_string(),
            queue_priority: priority,
            youtube,
        }
    }

    #[test]
    fn priority_beats_age_and_ties_keep_oldest_first() {
        let now = Instant::now();
        let default = YoutubeBackoff::default();
        let candidates = vec![
            candidate("older", 0, "2026-01-01T00:00:01Z", false),
            candidate("newer-high", 2, "2026-01-01T00:00:03Z", false),
            candidate("older-high", 2, "2026-01-01T00:00:02Z", false),
        ];
        let (picked, wake) = choose_next(&candidates, now, &default, 0);
        assert_eq!(picked.map(|entry| entry.id.as_str()), Some("older-high"));
        assert_eq!(wake, None);

        let ties = vec![
            candidate("newer", 0, "2026-01-01T00:00:03Z", false),
            candidate("oldest", 0, "2026-01-01T00:00:01Z", false),
        ];
        let (picked, _) = choose_next(&ties, now, &default, 0);
        assert_eq!(picked.map(|entry| entry.id.as_str()), Some("oldest"));
    }

    #[test]
    fn youtube_gates_filter_candidates_before_priority() {
        let now = Instant::now();
        let blocked = now + Duration::from_secs(120);
        let backoff = YoutubeBackoff {
            blocked_until: Some(blocked),
            ..YoutubeBackoff::default()
        };
        let candidates = vec![
            candidate("youtube-high", 9, "2026-01-01T00:00:01Z", true),
            candidate("other-site", 0, "2026-01-01T00:00:02Z", false),
        ];
        let (picked, wake) = choose_next(&candidates, now, &backoff, 0);
        assert_eq!(picked.map(|entry| entry.id.as_str()), Some("other-site"));
        assert_eq!(wake, Some(blocked));

        let (picked, wake) = choose_next(&candidates[..1], now, &backoff, 0);
        assert!(picked.is_none());
        assert_eq!(wake, Some(blocked));

        let pacing = YoutubeBackoff {
            pacing: true,
            ..YoutubeBackoff::default()
        };
        let (picked, wake) = choose_next(&candidates, now, &pacing, 1);
        assert_eq!(picked.map(|entry| entry.id.as_str()), Some("other-site"));
        assert_eq!(wake, None);
    }

    #[test]
    fn each_download_next_ranks_above_existing_priorities() {
        assert_eq!(next_queue_priority(std::iter::empty()), 1);
        assert_eq!(next_queue_priority([0, 2, 1]), 3);
        assert_eq!(next_queue_priority([i64::MAX]), i64::MAX);
    }
}
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm test:rust`
Expected: FAIL to compile because `QueuedCandidate`, `choose_next`, and `next_queue_priority` do not exist.

- [ ] **Step 3: Implement selection, prioritize, and the Tauri command**

- `next_queue_priority(queued)` returns `queued.into_iter().max().unwrap_or(0).saturating_add(1)`.
- `choose_next`: iterate candidates in slice order; for `youtube` candidates call `youtube_gate(now, backoff, youtube_running)`, skipping `WaitUntil`/`WaitForRunning` and recording the earliest `WaitUntil` in `wake_at`; among remaining candidates pick the greatest `queue_priority`, using smaller `created_at` as the tie-breaker; return `(best, wake_at)`.
- Refactor `schedule()` to collect the eligible `QueuedCandidate`s from queued, not-in-flight items (keep the `running >= concurrency` check and all locking behavior), call `choose_next`, schedule the wake if no item was chosen, and otherwise mark the chosen id's item `Downloading` as it does today.
- Add `DownloadManager::prioritize(self: &Arc<Self>, id: &str) -> Result<DownloadItem>`:
  - While holding the `items` map lock (serializing rapid clicks), compute `next_queue_priority` over `status == Queued` items, find `id` (`bail!("download not found")` if absent), lock the target and require `status == Queued` (`bail!("only queued downloads can be moved next")` otherwise).
  - Clone the previous item, set `queue_priority` to the computed value and `updated_at` to now, then persist with `upsert_download`. If persistence fails, restore the previous value into the in-memory item and return the error.
  - Drop locks, call `self.spawn_schedule()`, and return the updated snapshot. Do not emit a status event.
- `commands/download.rs`: add `prioritize_download` calling `manager.prioritize(&id).map_err(|err| err.to_string())`.
- `lib.rs`: register `commands::prioritize_download` in `generate_handler!` next to `resume_download`.

- [ ] **Step 4: Run Rust tests and lint checks**

Run: `pnpm test:rust`
Expected: PASS, including the three new tests and all existing tests.
Run: `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --locked -- -D warnings`
Expected: PASS with no warnings.
Run: `cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/engine/manager.rs src-tauri/src/commands/download.rs src-tauri/src/lib.rs
git commit -m "Honor queue priority in the scheduler"
```

---

### Task 3: Bridge, store action, and waiting-row sorting

**Files:**

- Modify: `src/lib/types.ts` (`DownloadItem`)
- Modify: `src/lib/tauri.ts` (`api`)
- Modify: `src/stores/downloadStore.ts` (`DownloadState`, store actions)
- Modify: `src/features/queue/order.ts` (`orderActive`)
- Test: `src/features/queue/order.test.ts`

**Interfaces:**

- Consumes: `prioritize_download` command from Task 2.
- Produces: `DownloadItem.queuePriority?: number`; `api.prioritizeDownload(id)`; `useDownloadStore.getState().prioritize(id)`; `orderActive` ordering by priority.

- [ ] **Step 1: Write failing `orderActive` tests**

Add to `orderActive` describe block in `order.test.ts`:

```ts
it("puts prioritized queued rows first and keeps equal priorities oldest first", () => {
  const stored = [
    playlist(1),
    playlist(2, { queuePriority: 2 }),
    playlist(3, { queuePriority: 1 }),
    playlist(4, { queuePriority: 2 }),
  ];

  expect(titles(orderActive(stored))).toEqual([
    "Track 2",
    "Track 4",
    "Track 3",
    "Track 1",
  ]);
});

it("keeps a running download above prioritized queued rows", () => {
  const stored = [
    playlist(1, { queuePriority: 9 }),
    playlist(2, { status: "downloading" }),
  ];

  expect(titles(orderActive(stored))).toEqual(["Track 2", "Track 1"]);
});

it("ignores priority for paused rows", () => {
  const stored = [
    playlist(1, { status: "paused", queuePriority: 0 }),
    playlist(2, { status: "paused", queuePriority: 8 }),
    playlist(3, { queuePriority: 1 }),
    playlist(4, { queuePriority: 2 }),
  ];

  expect(titles(orderActive(stored))).toEqual([
    "Track 4",
    "Track 3",
    "Track 1",
    "Track 2",
  ]);
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm exec vitest run src/features/queue/order.test.ts`
Expected: the first test fails because priorities are ignored.

- [ ] **Step 3: Implement the frontend bridge, store action, and sorting**

- `types.ts`: add `queuePriority?: number;` to `DownloadItem` (optional so older payloads/mocks default to `0`).
- `tauri.ts`: add `prioritizeDownload: (id: string) => invoke<DownloadItem>("prioritize_download", { id }),`.
- `downloadStore.ts`: add `prioritize: (id: string) => Promise<void>` to `DownloadState`. Implementation awaits `api.prioritizeDownload(id)` and updates the matching row with `{ ...item, queuePriority: updated.queuePriority }` so an event that lands before the response cannot be overwritten. Let errors propagate.
- `order.ts`: after comparing `statusRank`, when both items are `queued`, compare `queuePriority ?? 0` descending before the existing `createdAt`/playlist comparison. Update the `orderActive` comment to mention priority.

- [ ] **Step 4: Run Vitest and typecheck**

Run: `pnpm exec vitest run src/features/queue/order.test.ts`
Expected: PASS.
Run: `pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/types.ts src/lib/tauri.ts src/stores/downloadStore.ts src/features/queue/order.ts src/features/queue/order.test.ts
git commit -m "Add Download next ordering to the queue store"
```

---

### Task 4: Queue menus, copy, mock, and Playwright coverage

**Files:**

- Modify: `src/features/queue/QueuePage.tsx`
- Modify: `src/lib/locales/en.json` (`queue`)
- Modify: `tests/e2e/fixtures.ts`
- Modify: `tests/e2e/global.d.ts`
- Test: `tests/e2e/queue.spec.ts`

**Interfaces:**

- Consumes: `useDownloadStore.prioritize` and `orderActive` from Task 3.
- Produces: `Download next` row/context menu action and mock command `prioritize_download`.

- [ ] **Step 1: Write the failing Playwright tests and mock behavior**

In `fixtures.ts`: extend `MockDownload` with `queuePriority?: number`, add a `prioritize_download` response that:

- reads `window.__mockPrioritizeError` and throws `new Error("Only queued downloads can be moved next")` when set;
- finds the row by `args.id`, throws if missing or not `queued`;
- sets `queuePriority = max(queued queuePriority ?? 0) + 1` and returns the row.

Add `queuePriority?: number` to the `__downloads` row type and `__mockPrioritizeError?: boolean` to `tests/e2e/global.d.ts`.

Add to `queue.spec.ts`:

```ts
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
```

- [ ] **Step 2: Run the queue E2E spec to verify it fails**

Run: `pnpm exec playwright test tests/e2e/queue.spec.ts`
Expected: FAIL because the menu item and mock command do not exist.

- [ ] **Step 3: Implement the UI and copy**

- `en.json` under `queue`: add
  - `"downloadNext": "Download next"`
  - `"downloadNextQueued": "“{{title}}” will download next."`
  - `"downloadNextFailed": "Could not move “{{title}}” to the front of the queue."`
- `QueuePage.tsx`:
  - Import `ArrowUp` from `lucide-react`.
  - Add a small `usePrioritizeDownload` hook near the menus: read `t`, `useDownloadStore((state) => state.prioritize)`, compute `title = item.title ?? item.url`, await `prioritize(item.id)` and call `toast.success(t("queue.downloadNextQueued", { title }))`; on catch call `toast.error(t("queue.downloadNextFailed", { title }))`.
  - In `QueueContextMenu` and `QueueRow`, use the hook and render the action only when `item.status === "queued"`:
    context menu uses `ContextMenuItem` with `icon={ArrowUp}`; row menu uses `MenuItem` with `icon={ArrowUp}`. Close the menu first, then `void prioritizeDownload(item)`. Place it before the existing pause/resume/cancel/remove actions.

- [ ] **Step 4: Run the E2E spec, lint, typecheck, and format check**

Run: `pnpm exec playwright test tests/e2e/queue.spec.ts`
Expected: PASS, including the three new tests.
Run: `pnpm lint`
Expected: PASS.
Run: `pnpm typecheck`
Expected: PASS.
Run: `pnpm format:check`
Expected: PASS (run `pnpm format` first if only formatting differs).

- [ ] **Step 5: Commit**

```bash
git add src/features/queue/QueuePage.tsx src/lib/locales/en.json tests/e2e/fixtures.ts tests/e2e/global.d.ts tests/e2e/queue.spec.ts
git commit -m "Add Download next to the queue menus"
```

---

### Task 5: Document the feature and run the full regression gates

**Files:**

- Modify: `CHANGELOG.md`
- Modify: `README.md`

**Interfaces:**

- Consumes: completed feature from Tasks 1–4.
- Produces: release note and feature-list entry; verified branch.

- [ ] **Step 1: Add the changelog entry and README mention**

Add at the top of `CHANGELOG.md` (above `## [0.21.1]`):

```markdown
## [Unreleased]

### Added

- Queued downloads now offer **Download next** in the row menu and right-click
  menu. The chosen item moves to the front of the waiting list, starts before
  older waiting items as slots open, and the choice survives a restart.
```

In `README.md`, extend the queue bullet with:
`A queued row can be moved to the front with **Download next**.`

- [ ] **Step 2: Run the complete local verification suite**

Run each command and require a PASS/zero warnings result:

```bash
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm test:e2e
pnpm test:scripts
pnpm build
cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --locked -- -D warnings
pnpm test:rust
```

- [ ] **Step 3: Commit the docs**

```bash
git add CHANGELOG.md README.md
git commit -m "Document Download next"
```
