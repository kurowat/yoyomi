# 読書管理 (Yoyomi)

Local-first tracker for manga / light-novel series: release schedules, reading
log, and a compact bookshelf. Runs as a web app for development and as a native
desktop app for daily use — same frontend, same database file format.

![app icon](icon.svg)

## Run

### Native app (daily use)

```bash
make -C native install   # builds (gcc + pkg-config) and installs to ~/.local/bin
reading-manager          # or launch from your app launcher
```

Requires: GTK 3, WebKitGTK 4.1 (`webkit2gtk-4.1`), SQLite 3, json-glib,
libsoup 3 — all present on a stock Arch/Omarchy install.

### Web version (development / fallback)

```bash
npm start
# → http://localhost:3000 (falls back to 3001)
```

## Features

- **Dashboard** — slim today row （本日更新 / 本日読了 / countdown), sidebar filter
  rail (status, search with `genre:`/`status:`/`type:` query syntax, type,
  genre chips, publisher logo filters), 今日読んだ section and the shelf.
  Cards are compact list-like rows: cover, genres (amber bookmark pills),
  publisher logo under the cover, +1 / +n / undo, copy/open URL, edit/delete.
  Read-today cards get a dawn spine and an undo overlay on the cover.
- **Calendar** — 6-row month grid with adjacent-month days, count pills per
  day, release dots, weekend tints, keyboard navigation; day detail panel with
  covers, per-date undo, and that day's releases with a 読む button that logs
  the read for that date; slim monthly stats strip.
- **次回更新 (schedule)** — releases grouped 本日 / 明日 / 今週 / それ以降 with a
  summary strip, weekday segmented filter, and 読む on every row.
- **出版社のアイコン by URL** — adding a publisher accepts a site URL; its icon
  is fetched and stored locally. Unknown publishers without icons get a
  hash-colored monogram; series without covers get a generated cover tile.
  Taxonomy management (genres + publishers) lives in one tabbed modal.
- **Import / Export** (native app, データ section in the rail, or headless):
  `reading-manager --export <path>` / `--import <path>` (replace) / `--merge <path>`
  (merge) — validated import with automatic pre-import backup. Merge matches series
  by id, then NFKC/casefold-normalized title + type; existing metadata wins (empty
  fields filled), `episodes_read` is maxed, reading log is unioned; genres and
  publishers are remapped by name (case-insensitive).
- **Shortcuts**: `n` add series, `s` search, arrow keys over filter chips
  (dashboard); arrows move days in the calendar.

## Data storage

| Runtime | Database | Publisher icons |
|---|---|---|
| Web (`npm start`) | `./yoyomi.db` (SQLite, WAL) | `./assets/publishers/` (bundled) + fetched files |
| Native app | `~/.local/share/reading-manager/yoyomi.db` | `~/.local/share/reading-manager/assets/publishers/` |

Schema is normalized — `series`, `genres`, `publishers`, `series_genres`,
`series_publishers`, `reading_log` — and identical for both runtimes, so a
database file can move freely between them. On first native launch the repo
database is imported automatically.

## Development

```bash
npm test               # node:test suites (logic, DB layer, API contract)
npm run test:io        # native CLI E2E: export / import / merge on fixture DBs
npm run test:leak      # heap-growth check (10k update cycles)
make -C native test    # C DB-layer tests
make -C native leak-test   # ASan/LSan build of the same harness
node scripts/bench.js  # micro-benchmarks (see BENCHMARKS.md)
./scripts/leak-soak.sh 120 # GUI RSS soak (seconds)
```

Export files bundle referenced publisher icon files in an `_export_assets`
table, so import/merge restores them into the profile's
`assets/publishers/`. Raw DB files picked directly fall back to a sibling
`assets/publishers/` folder; the bundle table is stripped from the live DB.

Import/export/merge fixtures: `node scripts/make-test-dbs.js` writes
`tests/fixtures/` (gitignored) — `live.db` (baseline), `merge-source.db`
(conflicts: same id, normalized-title matches, genre/publisher collisions,
new series), `empty.db`, `missing-table.db`, `corrupt.db`, plus placeholder
icons under `assets/publishers/`. For a manual GUI check, copy `live.db` and
`assets/` to `~/.local/share/reading-manager/` and pick `merge-source.db` in
データ → マージ: expect 1 added, 4 updated, 0 unchanged.

Maintenance scripts: `scripts/fetch-covers.js` (fill missing covers from
publisher pages), `scripts/fetch-publisher-icons.py` (refresh bundled logos),
`scripts/seed-genres.js`, `scripts/reclassify-series.js`,
`scripts/migrate-to-yoyomi.js` (legacy `data.db` → `yoyomi.db`, historical).

## Project layout

```
index.html        SPA entry (web + native shell)
css/style.css     moonlight theme via CSS variables
js/               vanilla JS modules (no build step)
  api.js          HTTP client / native bridge transport + icons
  storage.js      in-memory cache (Store)
  data.js         business logic: schedule math, query/filter pipeline
  series.js       cards, add/edit modal, +1/+n, delete arming
  dashboard.js / calendar.js / schedule.js   pages
  taxonomy.js     shared genre/publisher manager (tabbed modal)
server.js + db.js Express + SQLite (web runtime)
native/           GTK3/WebKitGTK C app (modular: db/series/lookup/bridge/…)
tests/            node:test suites
scripts/          bench, leak soak, one-off maintenance/migration tools
```

## Tech stack

- **Frontend**: vanilla JS SPA, hash routing, no build step
- **Web backend**: Node.js + Express + `better-sqlite3`
- **Native shell**: C (GTK 3 + WebKitGTK, sqlite3 C API, json-glib, libsoup),
  assets embedded via GResource, JS↔C bridge mirroring the REST API
- **Theme**: 夜読 moonlight paper (favicon-derived navy/silver/periwinkle),
  CSS variables only — see `PLAN.md` for the design identity and
  `GLOSSARY.md` for domain terms
