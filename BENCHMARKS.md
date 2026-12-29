# Benchmarks — baseline 2026-12-28

Run: `node scripts/bench.js` (median of 5). Tests: `npm test`, `make -C native test`.

## Data pipeline (pure JS, vm-loaded `js/data.js`)
| Workload | n=52 | n=1,000 | n=10,000 |
|---|---|---|---|
| matchSeries (no filter) | 0.02ms | 0.12ms | 0.90ms |
| matchSeries (text+status) | 0.04ms | 0.33ms | 1.57ms |
| nextReleaseState ×n | 0.25ms | 3.04ms | 20.9ms |

Filtering is linear and far from any user-visible threshold at real scale (52 rows).

## DB layer (temp copy of yoyomi.db, better-sqlite3)
| Operation | Median |
|---|---|
| getSeries assemble (52 rows + junctions + log) | 0.27ms |
| updateSeries (junction replace) | 0.49ms |

## Scroll lag investigation
- Data/DB paths are sub-millisecond at real scale — not the cause.
- Suspect pinned on rendering: `main.c` forced `WEBKIT_DISABLE_DMABUF_RENDERER=1`
  (software compositing) from the blank-window debugging; the actual blank bug
  was a 0×0 WebView allocation (fixed via scrolled-window wrapper). The env var
  was removed 2026-12-28 and the app verified rendering on Wayland without it.
- Cheap wins applied with the removal: `content-visibility: auto` on
  series/schedule cards, `decoding="async"` on cover images.
