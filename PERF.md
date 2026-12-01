# Performance notes

Measurements are in this file so the same idea is not re-tried for free. Every
number below comes from the production bundle (`pnpm build`) served by
`vite preview`, driven by Playwright on the same machine, three runs per
scenario, comparing medians.

## How to measure

```bash
pnpm build
pnpm exec vite preview --port 4173 --strictPort
pnpm exec playwright test --config playwright.perf.config.ts
```

The harness in `tests/perf/measure.spec.ts` seeds the mocked backend with 0,
300 or 3000 finished downloads and reports first-contentful-paint, module
evaluation cost (via long tasks), DOM node count and mounted queue rows.

## Ledger

| Idea                                      | Baseline                                                                                   | Result                                                                                         | Verdict                                                                                               |
| ----------------------------------------- | ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Virtualize the queue history              | 300 rows: 9 542 DOM nodes, 834 ms worst long task. 3 000 rows: 763 ms worst long task      | 300 rows: 343–402 nodes, 238 ms. 3 000 rows: 96–132 ms, 402 nodes, 13 mounted rows             | **Kept** — the old list mounted one card per finished file, so a real history blocked the page        |
| Route-level code splitting (`React.lazy`) | Home: 541.6 kB entry (165.8 kB gzip), 151 ms worst long task, 460 ms FCP                   | Home: 455.0 kB entry (142.8 kB gzip) plus a per-page chunk, 86 ms worst long task, 372 ms FCP  | **Kept** — startup parses only the screen in front of the user                                        |
| Single-pass queue selectors               | 6 selectors over the whole queue = 6.66 ms per store update at 3 000 items (0.5 ms at 300) | —                                                                                              | **Not pursued** — measured, and it is not the bottleneck; the mount cost was rendering, not selection |
| Raise the queue overscan                  | —                                                                                          | Scroll tasks 50–98 ms at 3 000 rows during programmatic scrolling, below the 200 ms INP budget | **Not pursued** — inside budget for an extreme case                                                   |

## Considered and rejected

- **Byte-weighted taskbar progress.** The aggregate is per-run and count-based
  because `totalSize` only arrives partway through a run; weighting by bytes
  would make the bar jump backwards when the first size lands. Revisit only if
  sizes are known at queue time.

## Current costs (0.2.0)

- Cold start to first paint on the Home screen: ~370 ms; the longest single
  main-thread task is ~86 ms of module evaluation.
- Queue with 3 000 finished downloads: mounts 13 rows, ~400 DOM nodes, worst
  task ~130 ms on a full page load and ~65 ms when navigating from Home.
- Library: already virtualized per folder/grid row; 300 files keep the DOM
  under 400 nodes with a ~90 ms worst task.
- Interaction: typing a full URL produces no long tasks; select-all on 3 000
  rows produces no long tasks.

## Rules that keep it this way

- Only ids are selected by the queue page; each row subscribes to its own
  item, so a 10 Hz progress flush touches the rows that changed.
- Progress and log events are coalesced into one store update at ~10 Hz;
  status changes flush immediately.
- Long lists are virtualized (queue and library) rather than capped, so the
  scrollbar still represents the whole history.
- Startup code is split by route; heavy shared widgets (format picker, doctor)
  ride along with the page that uses them.
