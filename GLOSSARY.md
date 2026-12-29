# Domain Glossary

Working names for the domain concepts the code manipulates. Add here when a
refactor names a new concept; this is also the vocabulary the bookkeeping
UI (読書管理) speaks.

- **series** — a tracked manga (`manga`) or light novel (`light_novel`) serial,
  carrying a status, a reading log (`reading_dates` / `reading_log`), and an
  optional release schedule. (Renamed from `work` with the yoyomi.db migration.)
- **genre** / **tag** — classification pickers on a series (junction tables
  `series_genres` / `series_tags`, order preserved via `position`).
- **reading log** — the per-series `reading_dates`: the dates on which that work
  was marked read.
- **log reading** — the one operation that records a read on a series: bumps
  `episodesRead`, moves the *release schedule* forward to that date, re-anchors
  the weekday for weekly/biweekly works, and appends to the **reading log**.
  Unticking (`untickRead`) only removes the log entry — it never rolls back the
  episode count or the release date.
- **release schedule** — the raw per-series projection fields:
  `schedule_type` (daily / weekly / biweekly / monthly_weekday / irregular),
  `schedule_day_of_week`, `schedule_week_of_month`, `last_release_date`.
  (`release_interval` is derived from `schedule_type`, never stored.)
- **release-state** — the *derived* answer about a work's releases: whether a
  given date is a release day, what the next release is, and how many calendar
  days away it falls. Candidate 1 deepens this into a single interface so the
  views stop re-deriving it.
