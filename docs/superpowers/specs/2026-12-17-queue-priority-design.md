# Queue priority ("Download next") design

## Intent

Long playlists can leave a specific video or track waiting behind hundreds of
entries. Today the queue runs waiting items in the order they were queued, and
the only way to jump an item ahead is to cancel or remove it and queue it
again, which loses its history and playlist placement.

## Goals

- A queued row offers **Download next** from both its row menu and right-click
  menu.
- Choosing it moves that item to the front of the waiting list immediately and
  persists the choice across restarts.
- The scheduler starts prioritized waiting items before older unprioritized
  ones, while leaving running downloads alone.
- One toast confirms the action; failure shows an error toast and changes
  nothing.
- Existing databases migrate in place without reordering existing rows.

## Non-goals

- Preempting a download that is already running.
- Full drag-and-drop or arbitrary manual reordering. A later reorder feature can
  build on the same stored order.
- Reordering finished history, the Library, or unprioritized playlist entries.
- Duplicate-link detection.

## Approaches

1. **Stored queue priority plus one action (chosen).** Add a
   `queue_priority INTEGER NOT NULL DEFAULT 0` column. **Download next** sets
   the item's priority above every other waiting item. The scheduler picks the
   highest priority queued item first, then falls back to oldest `created_at`.
   The queue view sorts waiting items the same way. Small, explicit, keyboard
   accessible, and preserves playlist order for untouched items.
2. **Drag-and-drop reorder.** More flexible for arbitrary order, but needs drag
   handles inside a virtualized list, touch and keyboard reordering, and
   renumbering large queues. Deferred until a simple priority action proves
   useful.
3. **Rewrite `created_at` or remove and requeue.** Avoids a schema change, but
   corrupts Library sorting and history dates, or loses progress and playlist
   metadata. Rejected.

## Design

- **Storage:** add `queue_priority` to the `downloads` table in both the fresh
  schema and the `ensure_column` migration. `DownloadItem` carries it through
  the existing upsert/read paths and serializes it to the frontend as
  `queuePriority` (default `0` for older payloads).
- **Manager:** `prioritize(id)` only changes a `queued` item. It sets the item's
  priority to the highest priority among queued items plus one, persists it,
  wakes the scheduler, and returns the updated item. A non-queued or missing
  item is not modified. The scheduler chooses the highest-priority eligible
  queued item, with oldest `created_at` as the tie-breaker. YouTube pacing and
  concurrency gates still filter eligibility first.
- **Frontend:** add `prioritizeDownload(id)` to the Tauri bridge and
  `prioritize(id)` to the download store, replacing the returned item in state.
  `orderActive` sorts waiting items by priority (highest first) before
  `created_at` and playlist order. The row menu and context menu show
  **Download next** only for `queued` rows; success is announced with
  `“{{title}}” will download next.` (localized in `en.json`).
- **Verification:** Rust tests cover the migration/round-trip and scheduler
  selection order; Vitest covers `orderActive`; Playwright covers the menu
  action, toast, and moved row. Existing suite, formatting, lint, typecheck and
  Clippy stay green.
