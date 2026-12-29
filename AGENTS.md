# Reading Manager (読書管理)

## 1. Project Overview
Node.js + Express + SQLite SPA for tracking manga/light novel reading progress. Server serves a single-page dashboard with hash-based routing, CRUD for series/genres/tags, and a calendar/schedule view for release tracking.

## 2. Architecture

```
server.js          ← Express server (runtime entry, requires db.js)
db.js              ← SQLite layer (better-sqlite3) over yoyomi.db (normalized series schema)
js/                ← Vanilla JS frontend modules (served directly)
  api.js           ← fetch calls to /api/*
  data.js          ← business logic (schedules, next-release math)
  storage.js       ← in-memory cache + server health check
  series.js        ← series cards, add/edit modal, +1/+n, delete arming
  dashboard.js     ← stats, search, filters, series list
  calendar.js      ← month grid + day detail + monthly summary
  schedule.js      ← next-release list with day-of-week filter
  genres.js / tags.js ← management modals
  app.js           ← init, hash routing, shortcuts, toasts
css/style.css      ← 夜読 theme (midnight/moonlight/dawn) via CSS variables
index.html         ← SPA entry (served at / and /reading)
yoyomi.db          ← SQLite database (WAL mode, gitignored); legacy data.db.v1 kept as rollback
PLAN.md            ← current design plan + build steps
```

**Data flow:** Browser → `js/api.js` (fetch calls) → `js/data.js` (business logic) → `js/storage.js` (cache) → `server.js` (Express routes) → `db.js` (SQLite CRUD).

## 3. Conventions

- **Naming:** `const X = { method() {} }` module pattern (App, Data, Api, Dashboard, Series, etc.); DB/API fields are snake_case (`series`, `genre_ids`, `reading_dates`)
- **IDs:** `Date.now().toString(36) + Math.random().toString(36).slice(2, 13)`
- **Dates:** `YYYY-MM-DD` strings (`fmtDate` in `js/storage.js`); day-of-week is 0=Mon…6=Sun
- **Theme:** CSS variables only, defined in `:root` in `css/style.css`. `--lamp` is the single interactive accent; `--dawn` is reserved for the "read today" state. No new colors without updating PLAN.md.
- **JS:** no build step, no modules — plain scripts in dependency order at the bottom of `index.html`.

## 4. Run

```bash
npm start   # → http://localhost:3000 (falls back to 3001)
```

## 5. Notes

- `yoyomi.db` replaced `data.db` (2026-12-28): normalized tables (`series`, `series_genres`, `series_tags`, `reading_log`); migration script at `scripts/migrate-to-yoyomi.js`.
- The frontend re-renders lists on every mutation (`App.refresh()`); keep card rendering cheap.
- Design identity lives in PLAN.md — read it before restyling.
- `inspect_image` vision config (`.pi/settings.json` → `visionConfig`): pair the model with its provider — `gemini-flash-latest` → `watson-gateway-online`, `qwen3-vl-4b` → `watson-gateway-local`. `baseUrl` stays `http://localhost:8000` (the extension appends `/v1/chat/completions`).
  - `qwen3-vl-4b` runs on a GTX 1650 Mobile (~4 tok/s) behind a 120s gateway timeout, so set `maxTokens: 300` (~70s). The extension default of 4096 makes the model generate past the timeout → `504 upstream timeout`.
