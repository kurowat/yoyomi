// DB-layer tests against a temp yoyomi.db (READING_MANAGER_DB override).
const { test, before } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-db-test-'));
process.env.READING_MANAGER_DB = path.join(tmp, 'test.db');
const db = require('../db');
const Database = require('better-sqlite3');

let g1, g2, t1, t2;
before(() => {
  g1 = db.createGenre('アクション').id;
  g2 = db.createGenre('ファンタジー').id;
  t1 = db.createPublisher('長編').id;
  t2 = db.createPublisher('短編').id;
});

test('genre/tag name uniqueness is case-insensitive', () => {
  assert.throws(() => db.createGenre('アクション'));
  assert.throws(() => db.createPublisher('長編'));
});

test('create + assemble: junction order preserved, one publisher kept, interval synthesized', () => {
  const s = db.createSeries({
    title: 'Order Test', type: 'manga', genre_ids: [g2, g1], publishers: [t1, t2],
    status: 'ongoing', schedule_type: 'weekly', schedule_day_of_week: 2,
    reading_dates: ['2026-12-22', '2026-12-21']
  });
  assert.deepEqual(s.genre_ids, [g2, g1]);
  assert.deepEqual(s.publishers, [t1]);
  assert.deepEqual(s.reading_dates, ['2026-12-21', '2026-12-22']); // sorted on read
  assert.equal(s.release_interval, 7);
  assert.equal(s.last_release_date, null);
  assert.equal(s.schedule_week_of_month, null);
  const raw = new Database(process.env.READING_MANAGER_DB);
  assert.throws(() => raw.prepare(
    'INSERT INTO series_publishers (series_id, publisher_id, position) VALUES (?, ?, ?)'
  ).run(s.id, t2, 1));
  raw.close();
  return s.id;
});

test('empty title rejected by CHECK; dropped status coerced to ongoing', () => {
  assert.throws(() => db.createSeries({ title: '  ', type: 'manga' }));
  const s = db.createSeries({ title: 'Dropped Status', type: 'manga', status: 'dropped', schedule_type: '' });
  assert.equal(s.status, 'ongoing');
  assert.equal(s.schedule_type, 'irregular');
  assert.equal(s.release_interval, 0);
});

test('update replaces junctions transactionally', async () => {
  const s = db.createSeries({ title: 'Upd', type: 'manga', genre_ids: [g1], reading_dates: ['2026-01-01'] });
  const u = db.updateSeries(s.id, { genre_ids: [g2], reading_dates: ['2026-01-01', '2026-01-02'], episodes_read: 4 });
  assert.deepEqual(u.genre_ids, [g2]);
  assert.equal(u.episodes_read, 4);
  assert.deepEqual(u.reading_dates, ['2026-01-01', '2026-01-02']);
});

test('genre delete restricted while in use; tag delete cascades links', () => {
  const s = db.createSeries({ title: 'Links', type: 'manga', genre_ids: [g1], publishers: [t1] });
  assert.throws(() => db.deleteGenre(g1));
  db.deletePublisher(t1);
  assert.deepEqual(db.getSeriesById(s.id).publishers, []);
});

test('delete series cascades junctions and reading log', () => {
  const s = db.createSeries({ title: 'Bye', type: 'manga', genre_ids: [g1], reading_dates: ['2026-02-01'] });
  db.deleteSeries(s.id);
  assert.equal(db.getSeriesById(s.id), null);
  const raw = new Database(process.env.READING_MANAGER_DB, { readonly: true });
  const orphan = raw.prepare('SELECT (SELECT COUNT(*) FROM series_genres WHERE series_id=?) + (SELECT COUNT(*) FROM reading_log WHERE series_id=?) AS c').get(s.id, s.id).c;
  raw.close();
  assert.equal(orphan, 0);
});
