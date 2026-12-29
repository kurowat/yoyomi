# Reading Manager (読書管理)

## 1. Project Overview
Local-first manga / light-novel reading tracker with release schedules, a reading log, and a compact bookshelf. Two runtimes share the same frontend and SQLite schema:

- **Web app** — Node.js + Express + `better-sqlite3`, serves the SPA at `/` and `/reading` (development / fallback).
- **Native desktop app** — C / GTK 3 + WebKitGTK 4.1 (`native/`), embeds the same frontend via GResource and talks to the DB directly through a JS↔C bridge. Daily-use build, plus headless `--export` / `--import` / `--merge` modes.

## 2. Architecture

```
index.html         ← SPA entry (web + native shell); loads plain JS in dependency order
css/style.css      ← 夜読 theme via CSS variables
js/                ← Vanilla JS modules (no build step, no ES modules)
  api.js           ← HTTP client (/api/*) or native bridge transport + publisher icons / NativeData
  storage.js       ← in-memory cache (Store) + server health check
  data.js          ← business logic (schedule math, query/filter pipeline, CRUD wrappers)
  series.js        ← series cards, add/edit modal, +1/+n, delete arming
  dashboard.js     ← stats, search, filter rail, series list
  calendar.js      ← month grid + day detail + monthly summary
  schedule.js      ← next-release list with day-of-week filter
  taxonomy.js      ← shared genre/publisher management modal (tabbed)
  app.js           ← init, hash routing, shortcuts, toasts
server.js          ← Express server (web runtime entry, requires db.js)
db.js              ← SQLite layer (better-sqlite3) for the web runtime
native/            ← GTK 3 / WebKitGTK C desktop app
  Makefile         ← build / install / test / leak-test; embeds index/css/js/icon via GResource
  src/main.c       ← GTK app entry + headless CLI flags
  src/window.c     ← WebKit window, bridge wiring, file pickers
  src/assets.c     ← app:// asset scheme (bundled frontend + icon files)
  src/db.c         ← schema/migrations, data dir, publisher icon backfill
  src/series.c     ← series CRUD + junction/reading-log assembly
  src/lookup.c     ← genres/publishers CRUD + publisher icon fetch
  src/jsonutil.c   ← JSON helpers
  src/bridge.c     ← JS↔C bridge mirroring the REST API + db.export/import/merge + url.open
  src/dataio.c     ← export / replace import / merge, icon bundling, pre-import backups
  tests/test_db.c  ← headless C DB/series/dataio/bridge tests
tests/             ← node:test suites (data, db, server/API, io E2E, leak)
scripts/           ← fixture generator, benchmarks, soak, maintenance/migration tools
yoyomi.db          ← web SQLite DB (WAL mode, gitignored)
PLAN.md            ← design identity (read before restyling)
README.md          ← user-facing features, storage table, dev commands
GLOSSARY.md        ← domain terms
BENCHMARKS.md      ← benchmark notes
```

**Data flow:**
- **Web:** UI modules → `Data` (business logic) → `Api` (`fetch /api/*`) → `server.js` → `db.js` → `yoyomi.db`; `Store` caches `{ series, genres, publishers }`.
- **Native:** same UI modules → `Data` → `Api`, but `js/api.js` detects `window.webkit.messageHandlers.native` and routes `/api/*` calls to `_bridge(...)` → `native/src/bridge.c` → C modules (`series.c`, `lookup.c`, `db.c`). Export/import/merge UI calls `db.export` / `db.import` / `db.merge` directly; external links use `url.open`.

## 3. Conventions

- **Naming:** `const X = { method() {} }` module pattern (App, Data, Api, Dashboard, Series, Taxonomy, etc.); DB/API fields are snake_case (`series`, `genre_ids`, `publishers`, `reading_dates`).
- **IDs:** `Date.now().toString(36) + Math.random().toString(36).substring(2, 11)` in JS; `native/src/db.c` has the equivalent base36 generator (`db_new_uid`).
- **Dates:** `YYYY-MM-DD` strings (`fmtDate` in `js/storage.js`); day-of-week is 0=Mon…6=Sun.
- **Theme:** CSS variables only, defined in `:root` in `css/style.css`. `--lamp` is the single interactive accent; `--dawn` is reserved for the "read today" state. No new colors without updating PLAN.md.
- **JS:** no build step, no modules — plain scripts in dependency order at the bottom of `index.html`.
- **Schema parity:** `db.js` and `native/src/db.c` define the same tables/indexes/migrations; API routes in `server.js` and bridge methods in `native/src/bridge.c` must stay in sync. Changing schema or API behavior means updating both runtimes.
- **Native frontend embedding:** `index.html`, `css/style.css`, `js/*.js`, and `icon.svg` are compiled into the binary through `native/resources.xml` / Makefile `EMBEDDED`. After frontend edits, rebuild the native binary (`make -C native all`) and relaunch the app to pick them up.
- **Publishers:** one publisher per series, enforced by `UNIQUE INDEX idx_series_publishers_one ON series_publishers(series_id)`. API/UI still expose `publishers` as an array of 0–1 ids. The dashboard publisher filter is single-select (one at a time; click again to clear); the series modal picker selects one at a time. Genre filtering stays multi-select AND.
- **Data deletion rules:** deleting a genre in use is blocked (`RESTRICT`); deleting a publisher cascades its `series_publishers` links and removes its icon file (data dir only).

## 4. Data storage, import / export / merge

- **Web:** `./yoyomi.db`, icons in `./assets/publishers/` (gitignored; fetched files or local copies).
- **Native:** `~/.local/share/reading-manager/yoyomi.db` (`XDG_DATA_HOME/reading-manager/yoyomi.db`), icons in `<data dir>/assets/publishers/`. On first native launch, `./yoyomi.db` is copied in if present.
- **Schema:** `series`, `genres`, `publishers`, `series_genres`, `series_publishers`, `reading_log` (plus `UNIQUE INDEX idx_series_publishers_one`). `yoyomi.db` replaced `data.db` on 2026-12-28; migration script: `scripts/migrate-to-yoyomi.js` (historical).
- **Publisher icons:** known publisher logos are backfilled from files present in the data assets dir (no bundled assets in the repo); adding/editing a publisher accepts a site URL and fetches the icon via `POST /api/publishers/fetch-icon` / native `publishers.fetchIcon`. Missing icons fall back to hash-colored monograms; missing covers to generated cover tiles.
- **Export:** `reading-manager --export <path>` copies the live DB (including uncheckpointed WAL frames) and bundles referenced icon files in `_export_assets`.
- **Replace import:** `--import <path>` validates tables, integrity, foreign keys; normalizes legacy multi-publisher rows to the lowest `position`; writes embedded/sibling icons; keeps a `.pre-import-<stamp>.bak` backup next to the live DB; strips `_export_assets`; swaps in the new DB. GUI import/export/merge lives in the rail データ section and is native-only.
- **Merge import:** `--merge <path>` works on a temp copy: series matched by id, else NFKC+casefold+whitespace-normalized title + type; live metadata wins (empty fields filled), `episodes_read` maxed, reading log unioned; genres/publishers matched by name `COLLATE NOCASE` with id collisions reallocated; publisher links keep live publisher else first imported publisher (genres append); icons filled only if empty; pre-import backup + atomic swap.
- **Fixtures:** `node scripts/make-test-dbs.js` (or `generate()` export) writes gitignored `tests/fixtures/`: `live.db`, `merge-source.db`, `empty.db`, `missing-table.db`, `corrupt.db`, and placeholder icons.

## 5. Run

```bash
# Native desktop app (daily use)
make -C native install   # builds + installs ~/.local/bin/reading-manager, .desktop, icon
reading-manager
# If the app is running while rebuilding, install via cp+mv (cp over running binary can fail) and relaunch.
# Requires GTK 3, WebKitGTK 4.1, SQLite 3, json-glib, libsoup 3.

# Web version (development / fallback)
npm start                # → http://localhost:3000 (falls back to 3001)
```

Headless native CLI: `reading-manager --export <path>`, `--import <path>`, `--merge <path>`.

## 6. Tests

```bash
npm test                    # node:test: logic (data), DB layer, API contract
npm run test:io             # builds native then runs CLI export/import/merge E2E
npm run test:leak           # heap-growth check
make -C native test         # headless C DB/series/dataio/bridge tests
make -C native leak-test    # ASan/LSan build of the same C harness
node scripts/make-test-dbs.js  # regenerate tests/fixtures/
```

Other scripts: `bench.js`, `leak-soak.sh` (GUI RSS soak), `fetch-covers.js`, `fetch-publisher-icons.py`, `seed-genres.js`, `reclassify-series.js`, `migrate-to-yoyomi.js`.

## 7. Notes

- The frontend re-renders lists on every mutation (`App.refresh()`); keep card rendering cheap.
- Keyboard shortcuts (`n`, `s`, arrows, etc.) are ignored while any `.modal-overlay.open` exists, while typing in inputs/textareas/selects, and during IME composition.
- Design identity lives in `PLAN.md` — read it before restyling.
- `inspect_image` vision config (`.pi/settings.json` → `visionConfig`): pair the model with its provider — `gemini-flash-latest` → `watson-gateway-online`, `qwen3-vl-4b` → `watson-gateway-local`. `baseUrl` stays `http://localhost:8000` (the extension appends `/v1/chat/completions`).
  - `qwen3-vl-4b` runs on a GTX 1650 Mobile (~4 tok/s) behind a 120s gateway timeout, so set `maxTokens: 300` (~70s). The extension default of 4096 makes the model generate past the timeout → `504 upstream timeout`.
