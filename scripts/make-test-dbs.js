#!/usr/bin/env node
// Deterministic fixture databases for manual + E2E testing of export/import/merge.
// Usage: node scripts/make-test-dbs.js [--out <dir>]   (default: tests/fixtures)
const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

const SCHEMA = `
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
  CREATE UNIQUE INDEX IF NOT EXISTS idx_series_publishers_one ON series_publishers(series_id);
  CREATE INDEX IF NOT EXISTS idx_reading_log_date ON reading_log(reading_date);
`;

const T0 = '2026-01-01T00:00:00.000Z';
const T1 = '2026-01-02T00:00:00.000Z';

function freshDb(file) {
  for (const f of [file, file + '-wal', file + '-shm'])
    fs.rmSync(f, { force: true });
  const db = new Database(file);
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  return db;
}

function addGenres(db, rows) {
  const st = db.prepare('INSERT INTO genres (id, name) VALUES (?, ?)');
  for (const [id, name] of rows) st.run(id, name);
}

function addPublishers(db, rows) {
  const st = db.prepare('INSERT INTO publishers (id, name, icon) VALUES (?, ?, ?)');
  for (const [id, name, icon] of rows) st.run(id, name, icon || '');
}

function addSeries(db, s) {
  const row = {
    url: '', cover: '', episodes_read: 0, status: 'ongoing',
    last_release_date: null, schedule_type: 'irregular',
    schedule_day_of_week: null, schedule_week_of_month: null,
    created_at: T0, updated_at: T1, ...s
  };
  db.prepare(`INSERT INTO series (id,title,type,url,cover,episodes_read,status,
      last_release_date,schedule_type,schedule_day_of_week,schedule_week_of_month,
      created_at,updated_at) VALUES
      (@id,@title,@type,@url,@cover,@episodes_read,@status,@last_release_date,
       @schedule_type,@schedule_day_of_week,@schedule_week_of_month,@created_at,@updated_at)`)
    .run(row);
  const insG = db.prepare('INSERT INTO series_genres (series_id, genre_id, position) VALUES (?, ?, ?)');
  (s.genres || []).forEach((gid, i) => insG.run(row.id, gid, i));
  const insP = db.prepare('INSERT INTO series_publishers (series_id, publisher_id, position) VALUES (?, ?, ?)');
  (s.publishers || []).forEach((pid, i) => insP.run(row.id, pid, i));
  const insL = db.prepare('INSERT INTO reading_log (series_id, reading_date) VALUES (?, ?)');
  (s.reading_dates || []).forEach(d => insL.run(row.id, d));
}

function makeLive(file) {
  const db = freshDb(file);
  addGenres(db, [['g-action', 'アクション'], ['g-old', '旧ジャンル']]);
  addPublishers(db, [
    ['p-pub-a', '出版社A', 'pub-a.png'],
    ['p-same', '同名社', 'same.png'],
    ['p-blank', '空アイコン', '']
  ]);
  addSeries(db, {
    id: 's-alpha', title: 'アルファ', type: 'manga', url: 'https://live/alpha',
    cover: 'live-alpha.jpg', episodes_read: 5, status: 'completed',
    last_release_date: '2026-01-01', schedule_type: 'weekly', schedule_day_of_week: 1,
    created_at: T0, updated_at: T1,
    genres: ['g-action'], publishers: ['p-pub-a'],
    reading_dates: ['2026-01-01', '2026-01-10']
  });
  addSeries(db, { id: 's-beta', title: 'Beta', type: 'manga', episodes_read: 3 });
  addSeries(db, { id: 's-foobar-manga', title: 'Foo Bar', type: 'manga', episodes_read: 1 });
  addSeries(db, { id: 's-foobar-ln', title: 'Foo Bar', type: 'light_novel', episodes_read: 2 });
  addSeries(db, {
    id: 's-live-only', title: 'Live Only', type: 'manga', url: 'https://live/only',
    cover: 'only.jpg', episodes_read: 10, last_release_date: '2026-01-05',
    schedule_type: 'weekly', schedule_day_of_week: 3,
    genres: ['g-old'], publishers: ['p-same']
  });
  db.close();
}

function makeMergeSource(file) {
  const db = freshDb(file);
  addGenres(db, [
    ['g-action-imp', 'アクション'],   // name match -> g-action
    ['g-old', '新ジャンル'],          // id collision -> fresh id
    ['g-new', '異世界']               // new
  ]);
  addPublishers(db, [
    ['p-imp-a', '出版社A', 'imp-a.png'],       // name match; live icon kept
    ['p-imp-new', '新出版社', 'new.png'],      // new
    ['p-imp-same', '同名社', 'imp-same.png'],  // name match; live icon kept
    ['p-imp-blank', '空アイコン', 'filled.png'] // name match; empty live icon filled
  ]);
  addSeries(db, {
    id: 's-alpha', title: 'アルファ改', type: 'manga', url: 'https://import/alpha',
    cover: 'import-alpha.jpg', episodes_read: 9, status: 'ongoing',
    last_release_date: '2026-02-01', schedule_type: 'daily',
    created_at: '2025-12-01T00:00:00.000Z', updated_at: '2026-03-01T00:00:00.000Z',
    genres: ['g-action-imp'], publishers: ['p-imp-new'],
    reading_dates: ['2026-01-10', '2026-02-02']
  });
  addSeries(db, {
    id: 's-beta-imp', title: '  BETA  ', type: 'manga', url: 'https://import/beta',
    cover: 'import-beta.jpg', episodes_read: 6, status: 'paused',
    created_at: '2025-06-01T00:00:00.000Z', updated_at: '2026-02-01T00:00:00.000Z',
    reading_dates: ['2026-02-03']
  });
  addSeries(db, {
    id: 's-fw', title: 'ＦＯＯ　ＢＡＲ', type: 'manga', episodes_read: 4,
    created_at: '2024-01-01T00:00:00.000Z', updated_at: '2024-01-01T00:00:00.000Z',
    reading_dates: ['2026-03-01']
  });
  addSeries(db, {
    id: 's-foobar-ln-imp', title: 'foo bar', type: 'light_novel', episodes_read: 8,
    created_at: '2024-04-01T00:00:00.000Z', updated_at: '2024-04-02T00:00:00.000Z',
    reading_dates: ['2026-03-02']
  });
  addSeries(db, {
    id: 's-new', title: '新連載', type: 'manga', url: 'https://import/new',
    cover: 'new.jpg', episodes_read: 2, last_release_date: '2026-04-01',
    schedule_type: 'monthly_weekday', schedule_day_of_week: 3, schedule_week_of_month: 2,
    created_at: '2026-04-01T00:00:00.000Z', updated_at: '2026-04-02T00:00:00.000Z',
    genres: ['g-new', 'g-old'], publishers: ['p-imp-same'],
    reading_dates: ['2026-04-01', '2026-04-02']
  });
  db.close();
}

function makeEmpty(file) {
  const db = freshDb(file);
  db.close();
}

function makeMissingTable(file) {
  const db = freshDb(file);
  db.exec('DROP TABLE reading_log');
  db.close();
}

function makeCorrupt(file) {
  for (const f of [file, file + '-wal', file + '-shm'])
    fs.rmSync(f, { force: true });
  fs.writeFileSync(file, 'not a sqlite database\n');
}

// Tiny valid 1x1 PNG used as placeholder publisher icons.
const PLACEHOLDER_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64');
const ICON_NAMES = ['pub-a.png', 'same.png', 'imp-a.png', 'new.png', 'imp-same.png', 'filled.png'];

function generate(outDir) {
  const dir = path.resolve(outDir);
  fs.mkdirSync(dir, { recursive: true });
  const p = name => path.join(dir, name);
  makeLive(p('live.db'));
  makeMergeSource(p('merge-source.db'));
  makeEmpty(p('empty.db'));
  makeMissingTable(p('missing-table.db'));
  makeCorrupt(p('corrupt.db'));
  const assetsRel = path.join('assets', 'publishers');
  const assetsDir = path.join(dir, assetsRel);
  fs.mkdirSync(assetsDir, { recursive: true });
  for (const name of ICON_NAMES) fs.writeFileSync(path.join(assetsDir, name), PLACEHOLDER_PNG);
  return {
    dir,
    files: [
      'live.db', 'merge-source.db', 'empty.db', 'missing-table.db', 'corrupt.db',
      ...ICON_NAMES.map(n => path.join(assetsRel, n))
    ],
    expected: {
      mergeIntoLive: { added: 1, updated: 4, unchanged: 0, genres: 2, publishers: 1, dates: 6 },
      mergeIntoEmpty: { added: 5, updated: 0, unchanged: 0, genres: 3, publishers: 4, dates: 7 }
    }
  };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  let out = path.join(__dirname, '..', 'tests', 'fixtures');
  const i = args.indexOf('--out');
  if (i >= 0 && args[i + 1]) out = args[i + 1];
  const res = generate(out);
  console.log(`fixtures written to ${res.dir}`);
  for (const f of res.files) console.log('  ' + f);
  console.log('Manual check: seed a profile with live.db + assets/publishers/, then データ → マージ with merge-source.db');
  console.log('Expected merge into live.db: 1 added, 4 updated, 0 unchanged '
    + '(2 genres, 1 publishers, 6 reading dates added)');
  console.log('Expected merge into empty.db: 5 added, 0 updated, 0 unchanged '
    + '(3 genres, 4 publishers, 7 reading dates added)');
}

module.exports = { generate };
