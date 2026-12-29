// One-off migration: legacy data.db (JSON-array columns) -> yoyomi.db (normalized).
// Usage: node scripts/migrate-to-yoyomi.js [srcDb] [dstDb]
// Refuses to overwrite an existing destination. Source is only read.
const Database = require('better-sqlite3');
const fs = require('fs');

const SRC = process.argv[2] || 'data.db';
const DST = process.argv[3] || 'yoyomi.db';
if (fs.existsSync(DST)) { console.error(`Destination exists, refusing to overwrite: ${DST}`); process.exit(1); }

const SCHEMA = `
CREATE TABLE series (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  type TEXT NOT NULL CHECK (type IN ('manga','light_novel')),
  url TEXT NOT NULL DEFAULT '',
  cover TEXT NOT NULL DEFAULT '',
  episodes_read INTEGER NOT NULL DEFAULT 0 CHECK (episodes_read >= 0),
  status TEXT NOT NULL DEFAULT 'ongoing' CHECK (status IN ('ongoing','paused','completed')),
  last_release_date TEXT CHECK (last_release_date IS NULL OR date(last_release_date) IS NOT NULL),
  schedule_type TEXT NOT NULL DEFAULT 'irregular'
    CHECK (schedule_type IN ('daily','weekly','biweekly','monthly_weekday','irregular')),
  schedule_day_of_week INTEGER CHECK (schedule_day_of_week BETWEEN 0 AND 6),
  schedule_week_of_month INTEGER CHECK (schedule_week_of_month BETWEEN 1 AND 4),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (schedule_type NOT IN ('weekly','biweekly','monthly_weekday') OR schedule_day_of_week IS NOT NULL),
  CHECK (schedule_type <> 'monthly_weekday' OR schedule_week_of_month IS NOT NULL)
);
CREATE TABLE genres (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE);
CREATE TABLE tags (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE);
CREATE TABLE series_genres (
  series_id TEXT NOT NULL REFERENCES series(id) ON DELETE CASCADE,
  genre_id TEXT NOT NULL REFERENCES genres(id) ON DELETE RESTRICT,
  position INTEGER NOT NULL,
  PRIMARY KEY (series_id, position)
);
CREATE TABLE series_tags (
  series_id TEXT NOT NULL REFERENCES series(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  PRIMARY KEY (series_id, position)
);
CREATE TABLE reading_log (
  series_id TEXT NOT NULL REFERENCES series(id) ON DELETE CASCADE,
  reading_date TEXT NOT NULL,
  PRIMARY KEY (series_id, reading_date)
);
CREATE INDEX idx_series_status ON series(status);
CREATE INDEX idx_series_type ON series(type);
CREATE INDEX idx_series_genres_genre ON series_genres(genre_id);
CREATE INDEX idx_series_tags_tag ON series_tags(tag_id);
CREATE INDEX idx_reading_log_date ON reading_log(reading_date);
`;

function parseJsonArray(v) {
  try { const a = JSON.parse(v || '[]'); return Array.isArray(a) ? a : []; }
  catch { return []; }
}
function dedupeKeepOrder(arr) { return [...new Set(arr)]; }

const src = new Database(SRC, { readonly: true });
const dst = new Database(DST);
dst.pragma('journal_mode = WAL');
dst.pragma('foreign_keys = ON');
dst.exec(SCHEMA);

const report = { orphansDropped: 0, mappedStatus: 0, mappedType: 0 };

const tx = dst.transaction(() => {
  // genres/tags with case-insensitive name dedupe (first id wins, others remap)
  function migrateLookup(table) {
    const remap = new Map(); const seenName = new Map();
    const ins = dst.prepare(`INSERT INTO ${table} (id, name) VALUES (?, ?)`);
    for (const r of src.prepare(`SELECT id, name FROM ${table}`).all()) {
      const key = (r.name || '').trim().toLowerCase();
      if (seenName.has(key)) { remap.set(r.id, seenName.get(key)); continue; }
      seenName.set(key, r.id); remap.set(r.id, r.id);
      ins.run(r.id, (r.name || '').trim());
    }
    return remap;
  }
  const genreRemap = migrateLookup('genres');
  const tagRemap = migrateLookup('tags');

  const insSeries = dst.prepare(`INSERT INTO series (id,title,type,url,cover,episodes_read,status,last_release_date,schedule_type,schedule_day_of_week,schedule_week_of_month,created_at,updated_at)
    VALUES (@id,@title,@type,@url,@cover,@episodes_read,@status,@last_release_date,@schedule_type,@schedule_day_of_week,@schedule_week_of_month,@created_at,@updated_at)`);
  const insSG = dst.prepare('INSERT INTO series_genres (series_id, genre_id, position) VALUES (?, ?, ?)');
  const insST = dst.prepare('INSERT INTO series_tags (series_id, tag_id, position) VALUES (?, ?, ?)');
  const insRL = dst.prepare('INSERT INTO reading_log (series_id, reading_date) VALUES (?, ?)');

  for (const w of src.prepare('SELECT * FROM works').all()) {
    let status = w.status;
    if (!['ongoing', 'paused', 'completed'].includes(status)) { status = 'paused'; report.mappedStatus++; }
    let type = w.type;
    if (!['manga', 'light_novel'].includes(type)) { type = 'manga'; report.mappedType++; }
    let scheduleType = w.scheduleType === 'monthly-weekday' ? 'monthly_weekday' : (w.scheduleType || 'irregular');
    if (!['daily', 'weekly', 'biweekly', 'monthly_weekday', 'irregular'].includes(scheduleType)) scheduleType = 'irregular';

    insSeries.run({
      id: w.id, title: w.title, type, url: w.url || '', cover: w.cover || '',
      episodes_read: Math.max(0, parseInt(w.episodesRead) || 0), status,
      last_release_date: w.lastReleaseDate || null,
      schedule_type: scheduleType,
      schedule_day_of_week: (typeof w.scheduleDayOfWeek === 'number' && w.scheduleDayOfWeek >= 0) ? w.scheduleDayOfWeek : null,
      schedule_week_of_month: (w.scheduleWeekOfMonth >= 1 && w.scheduleWeekOfMonth <= 4) ? w.scheduleWeekOfMonth : null,
      created_at: w.createdAt, updated_at: w.updatedAt
    });

    const genreIds = dedupeKeepOrder(parseJsonArray(w.genreIds).map(id => genreRemap.get(id)).filter(Boolean));
    genreIds.forEach((gid, i) => insSG.run(w.id, gid, i));
    const tagIds = dedupeKeepOrder(parseJsonArray(w.tags).map(id => tagRemap.get(id)).filter(Boolean));
    tagIds.forEach((tid, i) => insST.run(w.id, tid, i));
    report.orphansDropped += (parseJsonArray(w.genreIds).length - genreIds.length) + (parseJsonArray(w.tags).length - tagIds.length);

    dedupeKeepOrder(parseJsonArray(w.checkedDates)).sort().forEach(d => insRL.run(w.id, d));
  }
});
tx();

const fk = dst.prepare('PRAGMA foreign_key_check').all();
console.log('report:', report);
console.log('series:', dst.prepare('SELECT COUNT(*) c FROM series').get().c,
  '| genres:', dst.prepare('SELECT COUNT(*) c FROM genres').get().c,
  '| tags:', dst.prepare('SELECT COUNT(*) c FROM tags').get().c,
  '| series_genres:', dst.prepare('SELECT COUNT(*) c FROM series_genres').get().c,
  '| series_tags:', dst.prepare('SELECT COUNT(*) c FROM series_tags').get().c,
  '| reading_log:', dst.prepare('SELECT COUNT(*) c FROM reading_log').get().c);
console.log('foreign_key_check rows:', fk.length);
src.close(); dst.close();
if (fk.length) process.exit(1);
