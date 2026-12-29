# 夜読 (Yoyomi) — Design Identity

**Status:** fully applied (2026-08-17). This file is the design reference — read it before restyling.
**Constraint:** JS module architecture is frozen. (Data model/API were deliberately
migrated 2026-12-28 — see History: `data.db` → normalized `yoyomi.db`, `/api/series`.)

## 1. Subject

Personal manga / light-novel release tracker. One owner, daily use.
The page's single job: *what updates today, what did I read, what's coming.*
The emotional core is a **nightly ritual** — open the app, read the new chapter, check it off.

The favicon is exactly that ritual: a figure reading under a **moon**, in deep midnight blue,
with moonlight silver and a trace of dawn pink; warmed (2026-12-28) into lamplight —
the moon disc glows amber like a reading lamp, and the night turns warm brown.

## 2. Direction: 夜読 — the moonlight paper shelf (recolor 2026-12-29)

The app is a quiet paper bookshelf in daylight: cream paper, ink-brown text, one
clay-amber accent. The shelf itself is the hero — today compresses to one slim row,
filters live in a left rail, and works are compact list-like cards. The moon survives
only as a small wordmark mark; a work read today glows ember.

### 2.1 Palette (every value sampled from the favicon)

| Token | Hex | Role |
|---|---|---|
| `--night` | `#D9DFEC` | page background — dusty moonlight silver (from favicon) |
| `--night-2` | `#E8ECF5` | raised surfaces (header, cards, modals, rail) |
| `--night-3` | `#CCD6EA` | hover / wells |
| `--ink` | `#1F2A44` | primary text — softened favicon navy |
| `--ink-2` | `#49597C` | secondary text |
| `--ink-3` | `#51627F` | captions / tertiary |
| `--line` | `#B9C6DE` | hairlines, borders |
| `--lamp` | `#7C8FD6` | **the one interactive accent** — favicon periwinkle, deepened for light bg |
| `--lamp-strong` | `#3F54A8` | accent for small text (today numerals, genre chips) |
| `--dawn` | `#9E4A6E` | "read today" — favicon dawn pink, deepened |
| `--ongoing` | `#4C6A3E` | status glyph only |
| `--paused` | `#8A5F27` | status glyph only |
| `--done` | `#45705C` | status glyph only |
| `--manga` | `#4468B4` | book spine — manga (blue) |
| `--light-novel` | `#6E54A6` | book spine — light novel (violet) |
| `--danger` | `#A63E28` | delete / overdue (clay red) |

- `--lamp` is the only saturated interactive color (buttons, selected chips, focus, links, nav). A soft halo appears only around the moon disc; no generic glow elsewhere.
- `--dawn` appears only in the "read today" moment (spine, title, calendar reading dots).
- Status colors stay desaturated and live only on status glyphs/badges.
- Gradients only: the moon disc, a faint warm glow behind the hero, and subtle warm surface gradients on the hero/modal panels.
- No new colors without updating this file.

### 2.2 Type

| Role | Face | Use |
|---|---|---|
| Display | **Shippori Mincho B1** (600/700, Google Fonts) | wordmark, page titles, moon day-numeral, today numerals. Mincho is the print face of Japanese books — the subject's own typography. |
| Body | Noto Sans JP (system fallback) | all UI text |
| Data | `ui-monospace` stack, `tabular-nums` | countdowns, dates, episode counts, day filters |

Display face used only at the four "moment" spots; never for body copy.

### 2.3 Layout (shelf-first, current)

Header (wordmark · nav · connection) → slim today row → sidebar rail + shelf.

```
┌ 読書管理 ─────────── ダッシュボード カレンダー 次回更新 ── ●接続中 ┐
│ (moon) 12月(火)  1 本日更新  0 本日読了  次回まであと1日 [＋作品を追加] │
├──────────────┬────────────────────────────────────────────────────┤
│ [進行中][中断]…│ ── 今日読んだ ──                                  │
│ [search…]     │ [compact card: cover+publisher | title/genres …]  │
│ タイプ/ジャンル│ ── 本棚 ──                                        │
│ 出版社(icon)  │ [2-col grid of list-like cards]                   │
│ データ(入出力) │                                                    │
└──────────────┴────────────────────────────────────────────────────┘
```

- **Filter rail rules:** no 全 chips — nothing selected means all; clicking a
  selected chip clears it. Group labels sit above chips. Status chips at the
  rail top are the single status control. Publisher filters are logo-icon
  buttons (unselected = faded, selected = full opacity + amber ring) and are
  single-select (one publisher at a time; clicking it again clears).
- **Default shelf = ongoing.** On load (and after 全取消） the 進行中 chip is
  active; the 状態 pill's ✕ (or clicking it again) reveals all statuses.
- **Search count** lives outside the input as a mono badge; the search icon
  brightens to `--lamp` on focus.
- **Cards = books with a left spine** (manga blue / LN violet) and a **publisher
  logo under the cover** in the previously blank left-column space. Read-today
  → dawn spine/title with a one-shot glow and an undo overlay on the cover.
  Covers are a fixed 3:4 frame (`object-fit: contain`); missing/broken covers
  render a generated tile (title-derived hue, first character + title).
- **Genres vs publishers on cards:** genres are amber bookmark pills with text;
  publishers are logo icons only (tooltip/aria carries the name).
- **Calendar:** 6-row grid incl. adjacent-month days, `n件` count pills +
  release dots, today = lamp ring, selected = lamp fill, weekend tints; detail
  panel (sticky right on desktop) lists covers, undo, and that day's releases
  with a 読む log action. Monthly stats as a slim strip (no chart).
- **Schedule page:** grouped 本日 / 明日 / 今週 / それ以降 with sticky headers,
  summary strip, segmented weekday filter, 読む on every row; overdue = danger
  border, urgent (≤3 days) = lamp border.

### 2.4 Signature element

**The shelf.** Compact list-like cards (small cover thumb, title, episodes,
next-release) are the identity now — density and scan speed over scene-setting.
The moon is a 10px wordmark dot and a 34px today-row disc; the ember "read today"
spine is the only saturated moment besides the amber accent.

### 2.5 Behavior (no regressions)

Keyboard shortcuts (`n` / `s` / arrows), two-step delete arming, +n popover,
query-syntax search, reduced-motion support, visible focus, mobile FAB.

## 3. Deliberately skipped (YAGNI)

- One light theme only — dark mode was tried (2026-12-29) and reverted the same day at user request; no theme switcher.
- No animation/chart library — the only motion is the read-today glow (reduced-motion aware).
- No rewrite of the JS module architecture — it works.
- Genre/publisher management shares one parameterized UI (`js/taxonomy.js`, tabbed modal).
- Add when it hurts: per-publisher colors if the two spines prove insufficient (they won't).

## History

- 2026-12-29 — Publishers are single-select: dashboard publisher filter is
  one-at-a-time (like type); one publisher per series enforced by a unique
  index on `series_publishers(series_id)` (dedupe migration in web + native,
  import normalization, merge keeps live / first imported).
- 2026-12-29 — Tags renamed to publishers everywhere (DB tables, `/api/publishers`,
  UI label 出版社）; publisher icons by URL fetch (web + native bridge) stored in
  the data dir; icon-only selectors with transparency selected states;
  generated cover/monogram fallbacks. Backup `backup/pre-publishers-rename-20261229`.
- 2026-12-29 — Repo cleanup: untracked `.claude/` settings removed from git,
  consolidated `.gitignore`, DB backups moved out of the repo root to
  `~/.local/share/reading-manager/backups/`, README rewritten for web+native.

- 2026-12-29 — Moonlight recolor: light palette derived from the favicon
  (navy/silver/periwinkle/dawn pink, softened for eye comfort; deepened same
  day per feedback, page luminance 0.93→0.74). Dark-mode attempt reverted the same day (backup
  `backup/pre-dark-revert-20261229`).

- 2026-12-28 — Normalized DB migration: `data.db` → `yoyomi.db`; tables `series`,
  `series_genres`, `series_publishers` (then `series_tags`), `reading_log`; API renamed to `/api/series` with
  snake_case fields; frontend identifiers renamed Works→Series. Legacy file kept
  as `data.db.v1`. Backup `backup/pre-yoyomi-migration-20261228`.

- 2026-12-28 — Shelf-first light redesign: paper palette, slim today row, sidebar
  filter rail, compact cards, schedule as list rows. Backup `backup/pre-shelf-first-20261228`.

- 2026-12-28 — Warm-lamp redesign: warm brown/cream/amber palette, control band,
  rounder softer components; layout reworked, tokens above. Backup branch/tag
  `backup/pre-cozy-redesign-20261228` / `pre-cozy-redesign-20261228` taken first.

- 2026-08-17 — 夜読 redesign applied; TS port, legacy files, and dead code removed.
- 2026-08-17 — ponytail audit applied (net −475 lines, −0 deps); details in git log.
