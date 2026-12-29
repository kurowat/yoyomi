const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const DB_PATH = process.env.READING_MANAGER_DB || path.join(__dirname, 'yoyomi.db');
const DATA_DIR = path.dirname(DB_PATH);
const PUBLISHER_ASSETS = path.join(DATA_DIR, 'assets', 'publishers');

let _db = null;

function getDb() {
  if (_db) return _db;
  _db = new Database(DB_PATH);
  _db.pragma('journal_mode = WAL');
  _db.pragma('foreign_keys = ON');

  // Migration: tags/series_tags -> publishers/series_publishers (+icon column).
  {
    const has = t => !!_db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
    if (has('tags') && !has('publishers')) {
      _db.exec(`BEGIN;
        ALTER TABLE tags RENAME TO publishers;
        ALTER TABLE series_tags RENAME TO series_publishers;
        ALTER TABLE series_publishers RENAME COLUMN tag_id TO publisher_id;
        DROP INDEX IF EXISTS idx_series_tags_tag;
        COMMIT;`);
    }
    if (has('publishers')) {
      const cols = _db.prepare('PRAGMA table_info(publishers)').all();
      if (!cols.some(c => c.name === 'icon'))
        _db.exec("ALTER TABLE publishers ADD COLUMN icon TEXT NOT NULL DEFAULT ''");
    }
  }

  _db.exec(`
    CREATE TABLE IF NOT EXISTS series (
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
    CREATE TABLE IF NOT EXISTS genres (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE);
    CREATE TABLE IF NOT EXISTS publishers (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, icon TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS series_genres (
      series_id TEXT NOT NULL REFERENCES series(id) ON DELETE CASCADE,
      genre_id TEXT NOT NULL REFERENCES genres(id) ON DELETE RESTRICT,
      position INTEGER NOT NULL,
      PRIMARY KEY (series_id, position)
    );
    CREATE TABLE IF NOT EXISTS series_publishers (
      series_id TEXT NOT NULL REFERENCES series(id) ON DELETE CASCADE,
      publisher_id TEXT NOT NULL REFERENCES publishers(id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      PRIMARY KEY (series_id, position)
    );
    CREATE TABLE IF NOT EXISTS reading_log (
      series_id TEXT NOT NULL REFERENCES series(id) ON DELETE CASCADE,
      reading_date TEXT NOT NULL,
      PRIMARY KEY (series_id, reading_date)
    );
    CREATE INDEX IF NOT EXISTS idx_series_status ON series(status);
    CREATE INDEX IF NOT EXISTS idx_series_type ON series(type);
    CREATE INDEX IF NOT EXISTS idx_series_genres_genre ON series_genres(genre_id);
    CREATE INDEX IF NOT EXISTS idx_series_publishers_pub ON series_publishers(publisher_id);
    CREATE INDEX IF NOT EXISTS idx_reading_log_date ON reading_log(reading_date);
  `);
  // One publisher per series: keep the lowest-position publisher for legacy
  // rows (which could have several), then enforce it with a unique index.
  {
    const hasOneIdx = _db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='idx_series_publishers_one'").get();
    if (!hasOneIdx) {
      _db.exec(`BEGIN;
        DELETE FROM series_publishers
          WHERE (series_id, position) NOT IN (
            SELECT series_id, MIN(position) FROM series_publishers GROUP BY series_id
          );
        CREATE UNIQUE INDEX idx_series_publishers_one ON series_publishers(series_id);
        COMMIT;`);
    }
  }
  backfillPublisherIcons();
  return _db;
}

// Known publishers get their bundled logo copied into the data assets dir.
function backfillPublisherIcons() {
  const KNOWN = {
    "HERO's Web": 'heros-web.png', 'pixivコミック': 'pixiv.png', 'ReadRealm': 'readrealm.png',
    'なろう': 'narou.png', 'アルファポリス': 'alphapolis.png', 'カクヨム': 'kakuyomu.png',
    'カドコミ': 'kadocomi.png', 'コミックDAYS': 'comic-days.png', 'コミックガルド': 'comic-gardo.png',
    'コミックトレイル': 'comic-trail.png', 'コロナEX': 'corona-ex.png', 'サンデーうぇぶり': 'sunday-webry.png',
    'チャンピオンクロス': 'champion-cross.png', 'マガポケ': 'magapoke.png', 'ヤンジャン＋': 'yanjan-plus.png',
    'ヤンチャンWEB': 'yanchan-web.png', 'ヤンマガWEB': 'yanmaga-web.png', '漫画UP!': 'manga-up.png', '竹コミ': 'takecomic.png'
  };
  try {
    fs.mkdirSync(PUBLISHER_ASSETS, { recursive: true });
    const upd = _db.prepare("UPDATE publishers SET icon=? WHERE name=? AND icon=''");
    for (const [name, file] of Object.entries(KNOWN)) {
      if (fs.existsSync(path.join(PUBLISHER_ASSETS, file))) upd.run(file, name);
    }
  } catch (e) { console.error('publisher icon backfill:', e.message); }
}

function publisherAssetsDir() { return PUBLISHER_ASSETS; }

// release_interval is derived from schedule_type, never stored (synthesized on read)
function intervalFor(scheduleType) {
  if (scheduleType === 'daily') return 1;
  if (scheduleType === 'weekly') return 7;
  if (scheduleType === 'biweekly') return 14;
  if (scheduleType === 'monthly_weekday') return 30;
  return 0;
}

// ── Row transforms ──────────────────────────────────────

function seriesFromRow(r, genreIds, publisherIds, readingDates) {
  return {
    id: r.id, title: r.title, type: r.type, url: r.url, cover: r.cover,
    episodes_read: r.episodes_read,
    genre_ids: genreIds, publishers: publisherIds,
    status: r.status,
    last_release_date: r.last_release_date, // null when unset
    release_interval: intervalFor(r.schedule_type),
    schedule_type: r.schedule_type,
    schedule_day_of_week: r.schedule_day_of_week,
    schedule_week_of_month: r.schedule_week_of_month,
    reading_dates: readingDates,
    created_at: r.created_at, updated_at: r.updated_at
  };
}

function seriesToRow(w) {
  if (!w || typeof w !== 'object') throw new Error('Invalid series data');
  const dow = w.schedule_day_of_week;
  const wom = w.schedule_week_of_month;
  return {
    id: w.id || uid(),
    title: w.title || '',
    type: ['manga', 'light_novel'].includes(w.type) ? w.type : 'manga',
    url: w.url || '',
    cover: w.cover || '',
    episodes_read: Math.max(0, parseInt(w.episodes_read) || 0),
    status: ['ongoing', 'completed', 'paused'].includes(w.status) ? w.status : 'ongoing',
    last_release_date: (typeof w.last_release_date === 'string' && w.last_release_date) ? w.last_release_date : null,
    schedule_type: ['daily', 'weekly', 'biweekly', 'monthly_weekday', 'irregular'].includes(w.schedule_type) ? w.schedule_type : 'irregular',
    schedule_day_of_week: (typeof dow === 'number' && dow >= 0 && dow <= 6) ? dow : null,
    schedule_week_of_month: (typeof wom === 'number' && wom >= 1 && wom <= 4) ? wom : null,
    created_at: w.created_at || new Date().toISOString(),
    updated_at: new Date().toISOString()
  };
}

function assemble(rows) {
  const db = getDb();
  const genres = new Map();
  for (const r of db.prepare('SELECT series_id, genre_id FROM series_genres ORDER BY series_id, position').all())
    (genres.get(r.series_id) || genres.set(r.series_id, []).get(r.series_id)).push(r.genre_id);
  const publishers = new Map();
  for (const r of db.prepare('SELECT series_id, publisher_id FROM series_publishers ORDER BY series_id, position').all())
    (publishers.get(r.series_id) || publishers.set(r.series_id, []).get(r.series_id)).push(r.publisher_id);
  const dates = new Map();
  for (const r of db.prepare('SELECT series_id, reading_date FROM reading_log ORDER BY series_id, reading_date').all())
    (dates.get(r.series_id) || dates.set(r.series_id, []).get(r.series_id)).push(r.reading_date);
  return rows.map(r => seriesFromRow(r, genres.get(r.id) || [], publishers.get(r.id) || [], dates.get(r.id) || []));
}

function replaceLinks(id, genreIds, publisherIds, readingDates) {
  const db = getDb();
  db.prepare('DELETE FROM series_genres WHERE series_id = ?').run(id);
  db.prepare('DELETE FROM series_publishers WHERE series_id = ?').run(id);
  db.prepare('DELETE FROM reading_log WHERE series_id = ?').run(id);
  const sg = db.prepare('INSERT INTO series_genres (series_id, genre_id, position) VALUES (?, ?, ?)');
  [...new Set(Array.isArray(genreIds) ? genreIds : [])].forEach((gid, i) => sg.run(id, gid, i));
  const st = db.prepare('INSERT INTO series_publishers (series_id, publisher_id, position) VALUES (?, ?, ?)');
  [...new Set(Array.isArray(publisherIds) ? publisherIds : [])].slice(0, 1).forEach((pid, i) => st.run(id, pid, i));
  const rl = db.prepare('INSERT OR IGNORE INTO reading_log (series_id, reading_date) VALUES (?, ?)');
  (Array.isArray(readingDates) ? readingDates : []).forEach(d => rl.run(id, d));
}

// ── Series CRUD ─────────────────────────────────────────

function getSeries() {
  return assemble(getDb().prepare('SELECT * FROM series').all());
}

function getSeriesById(id) {
  const row = getDb().prepare('SELECT * FROM series WHERE id = ?').get(id);
  return row ? assemble([row])[0] : null;
}

function createSeries(data) {
  const db = getDb();
  const row = seriesToRow(data);
  const tx = db.transaction(() => {
    db.prepare(`INSERT INTO series (id,title,type,url,cover,episodes_read,status,last_release_date,schedule_type,schedule_day_of_week,schedule_week_of_month,created_at,updated_at)
      VALUES (@id,@title,@type,@url,@cover,@episodes_read,@status,@last_release_date,@schedule_type,@schedule_day_of_week,@schedule_week_of_month,@created_at,@updated_at)`).run(row);
    replaceLinks(row.id, data.genre_ids, data.publishers, data.reading_dates);
  });
  tx();
  return getSeriesById(row.id);
}

function updateSeries(id, data) {
  const db = getDb();
  const merged = { ...getSeriesById(id), ...data };
  const row = seriesToRow(merged);
  row.id = id; // ensure id doesn't change
  const tx = db.transaction(() => {
    db.prepare(`UPDATE series SET title=@title, type=@type, url=@url, cover=@cover, episodes_read=@episodes_read, status=@status,
      last_release_date=@last_release_date, schedule_type=@schedule_type, schedule_day_of_week=@schedule_day_of_week,
      schedule_week_of_month=@schedule_week_of_month, updated_at=@updated_at WHERE id=@id`).run(row);
    replaceLinks(id, merged.genre_ids, merged.publishers, merged.reading_dates);
  });
  tx();
  return getSeriesById(id);
}

function deleteSeries(id) {
  getDb().prepare('DELETE FROM series WHERE id = ?').run(id); // junctions/log cascade
}

// ── Genres CRUD ─────────────────────────────────────────

function getGenres() {
  return getDb().prepare('SELECT * FROM genres').all();
}

function createGenre(name) {
  if (!name || typeof name !== 'string') throw new Error('Invalid genre name');
  const id = uid();
  getDb().prepare('INSERT INTO genres (id, name) VALUES (?, ?)').run(id, name.trim());
  return { id, name: name.trim() };
}

function updateGenre(id, name) {
  if (!name || typeof name !== 'string') throw new Error('Invalid genre name');
  getDb().prepare('UPDATE genres SET name = ? WHERE id = ?').run(name.trim(), id);
  return { id, name: name.trim() };
}

function deleteGenre(id) {
  getDb().prepare('DELETE FROM genres WHERE id = ?').run(id); // RESTRICT: throws if in use
}

// ── Publishers CRUD ─────────────────────────────────────

function getPublishers() {
  return getDb().prepare('SELECT * FROM publishers').all();
}

function createPublisher(name, icon = '') {
  if (!name || typeof name !== 'string') throw new Error('Invalid publisher name');
  const id = uid();
  getDb().prepare('INSERT INTO publishers (id, name, icon) VALUES (?, ?, ?)').run(id, name.trim(), icon || '');
  return { id, name: name.trim(), icon: icon || '' };
}

function updatePublisher(id, name, icon) {
  if (!name || typeof name !== 'string') throw new Error('Invalid publisher name');
  const db = getDb();
  if (icon !== undefined) db.prepare('UPDATE publishers SET name = ?, icon = ? WHERE id = ?').run(name.trim(), icon || '', id);
  else db.prepare('UPDATE publishers SET name = ? WHERE id = ?').run(name.trim(), id);
  const row = db.prepare('SELECT * FROM publishers WHERE id = ?').get(id);
  return row ? { id: row.id, name: row.name, icon: row.icon } : { id, name: name.trim(), icon: icon || '' };
}

function deletePublisher(id) {
  const db = getDb();
  const row = db.prepare('SELECT icon FROM publishers WHERE id = ?').get(id);
  db.prepare('DELETE FROM publishers WHERE id = ?').run(id); // series_publishers cascade
  if (row && row.icon && DATA_DIR !== __dirname) { // repo-dir bundled assets stay put in web/dev mode
    try { fs.unlinkSync(path.join(PUBLISHER_ASSETS, path.basename(row.icon))); } catch {}
  }
}

// ── ID generation ───────────────────────────────────────

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).substring(2, 11);
}

module.exports = {
  getSeries, getSeriesById, createSeries, updateSeries, deleteSeries,
  getGenres, createGenre, updateGenre, deleteGenre,
  getPublishers, createPublisher, updatePublisher, deletePublisher, publisherAssetsDir
};
