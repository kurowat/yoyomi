// E2E tests for the native CLI export / import (replace) / merge (fixture DBs).
// Run: npm run test:io   (builds native/reading-manager first)
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const Database = require('better-sqlite3');
const { generate } = require('../scripts/make-test-dbs');

const BIN = path.join(__dirname, '..', 'native', 'reading-manager');

let root, fixtures;

const fixture = name => path.join(fixtures, name);

function scenario(name) {
  const dir = fs.mkdtempSync(path.join(root, name + '-'));
  const xdg = path.join(dir, 'xdg');
  const cwd = path.join(dir, 'cwd');
  fs.mkdirSync(cwd, { recursive: true });
  return { dir, xdg, cwd, profileDir: path.join(xdg, 'reading-manager') };
}

function seed(sc, fixtureName) {
  fs.mkdirSync(sc.profileDir, { recursive: true });
  fs.copyFileSync(fixture(fixtureName), path.join(sc.profileDir, 'yoyomi.db'));
}

const profileDb = sc => path.join(sc.profileDir, 'yoyomi.db');
const assetsDir = sc => path.join(sc.profileDir, 'assets', 'publishers');

function seedAssets(sc, names) {
  fs.mkdirSync(assetsDir(sc), { recursive: true });
  for (const n of names)
    fs.copyFileSync(fixture(path.join('assets', 'publishers', n)), path.join(assetsDir(sc), n));
}

function tableExists(db, name) {
  return !!one(db, "SELECT 1 AS x FROM sqlite_master WHERE type='table' AND name=?", name);
}

function runCli(args, sc) {
  return spawnSync(BIN, args, {
    cwd: sc.cwd,
    env: { ...process.env, XDG_DATA_HOME: sc.xdg },
    encoding: 'utf8'
  });
}

function openDb(file) {
  const db = new Database(file, { readonly: true });
  return db;
}

function one(db, sql, ...params) {
  return db.prepare(sql).get(...params);
}
function all(db, sql, ...params) {
  return db.prepare(sql).all(...params);
}
function count(db, table, where = '', ...params) {
  return db.prepare(`SELECT COUNT(*) AS n FROM ${table} ${where}`).get(...params).n;
}
function list(db, table) {
  return db.prepare(`SELECT * FROM ${table}`).all();
}

function backups(sc) {
  if (!fs.existsSync(sc.profileDir)) return [];
  return fs.readdirSync(sc.profileDir).filter(f => f.includes('.pre-import-') && f.endsWith('.bak'));
}

function dumpTables(file) {
  const db = openDb(file);
  const out = {
    series: all(db, 'SELECT * FROM series ORDER BY id'),
    genres: all(db, 'SELECT * FROM genres ORDER BY id'),
    publishers: all(db, 'SELECT * FROM publishers ORDER BY id'),
    series_genres: all(db, 'SELECT * FROM series_genres ORDER BY series_id, position'),
    series_publishers: all(db, 'SELECT * FROM series_publishers ORDER BY series_id, position'),
    reading_log: all(db, 'SELECT * FROM reading_log ORDER BY series_id, reading_date')
  };
  db.close();
  return out;
}

before(() => {
  assert.ok(fs.existsSync(BIN), `native binary missing: ${BIN} (run: make -C native all)`);
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-io-test-'));
  fixtures = path.join(root, 'fixtures');
  generate(fixtures);
});

after(() => {
  if (root) fs.rmSync(root, { recursive: true, force: true });
});

test('export writes a valid, complete database with embedded publisher icons', () => {
  const sc = scenario('export');
  seed(sc, 'live.db');
  seedAssets(sc, ['pub-a.png', 'same.png']);
  const out = path.join(sc.dir, 'exported.db');
  const r = runCli(['--export', out], sc);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(out));

  const db = openDb(out);
  assert.equal(one(db, 'PRAGMA integrity_check').integrity_check, 'ok');
  assert.equal(count(db, 'series'), 5);
  assert.equal(count(db, 'genres'), 2);
  assert.equal(count(db, 'publishers'), 3);
  assert.equal(count(db, 'series_genres'), 2);
  assert.equal(count(db, 'series_publishers'), 2);
  assert.equal(count(db, 'reading_log'), 2);
  assert.equal(count(db, '_export_assets'), 2);
  for (const name of ['pub-a.png', 'same.png']) {
    const row = one(db, 'SELECT data FROM _export_assets WHERE name=?', name);
    assert.deepEqual(row.data, fs.readFileSync(fixture(path.join('assets', 'publishers', name))));
  }

  const alpha = one(db, "SELECT * FROM series WHERE id='s-alpha'");
  assert.equal(alpha.title, 'アルファ');
  assert.equal(alpha.episodes_read, 5);
  assert.deepEqual(
    all(db, "SELECT reading_date FROM reading_log WHERE series_id='s-alpha' ORDER BY reading_date").map(r => r.reading_date),
    ['2026-01-01', '2026-01-10']
  );
  db.close();
});

test('replace import swaps contents and keeps a pre-import backup', () => {
  const sc = scenario('import');
  seed(sc, 'live.db');
  const r = runCli(['--import', fixture('merge-source.db')], sc);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'imported 5 series');

  const db = openDb(profileDb(sc));
  assert.equal(count(db, 'series'), 5);
  const alpha = one(db, "SELECT * FROM series WHERE id='s-alpha'");
  assert.equal(alpha.title, 'アルファ改');
  assert.equal(alpha.episodes_read, 9);
  assert.equal(alpha.status, 'ongoing');
  assert.equal(count(db, 'genres'), 3);
  assert.equal(count(db, 'publishers'), 4);
  assert.equal(tableExists(db, '_export_assets'), false);
  db.close();

  // raw fixture DB picked directly: sibling assets/ folder supplies its icons
  for (const name of ['imp-a.png', 'new.png', 'imp-same.png', 'filled.png']) {
    assert.deepEqual(
      fs.readFileSync(path.join(assetsDir(sc), name)),
      fs.readFileSync(fixture(path.join('assets', 'publishers', name)))
    );
  }

  const baks = backups(sc);
  assert.equal(baks.length, 1);
  const bak = openDb(path.join(sc.profileDir, baks[0]));
  assert.equal(count(bak, 'series'), 5);
  assert.equal(one(bak, "SELECT title FROM series WHERE id='s-alpha'").title, 'アルファ');
  assert.equal(count(bak, 'reading_log'), 2);
  bak.close();
});

test('replace import normalizes legacy multi-publisher DB to one publisher per series', () => {
  const sc = scenario('legacy-pubs');
  seed(sc, 'live.db');
  const legacy = path.join(sc.dir, 'legacy.db');
  fs.copyFileSync(fixture('merge-source.db'), legacy);
  const w = new Database(legacy);
  w.exec('DROP INDEX idx_series_publishers_one');
  w.prepare("INSERT INTO series_publishers (series_id, publisher_id, position) VALUES ('s-new','p-imp-new',1)").run();
  w.close();

  const r = runCli(['--import', legacy], sc);
  assert.equal(r.status, 0, r.stderr);
  const db = openDb(profileDb(sc));
  assert.deepEqual(
    all(db, "SELECT publisher_id FROM series_publishers WHERE series_id='s-new' ORDER BY position").map(x => x.publisher_id),
    ['p-imp-same']
  );
  assert.ok(one(db, "SELECT 1 AS x FROM sqlite_master WHERE type='index' AND name='idx_series_publishers_one'"));
  db.close();
});

test('merge applies conflict rules, remaps taxonomy, and is idempotent', () => {
  const sc = scenario('merge');
  seed(sc, 'live.db');
  seedAssets(sc, ['pub-a.png', 'same.png']);
  fs.writeFileSync(path.join(assetsDir(sc), 'new.png'), 'KEEP');
  let r = runCli(['--merge', fixture('merge-source.db')], sc);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(),
    'merged: 1 added, 4 updated, 0 unchanged (2 genres, 1 publishers, 6 reading dates added)');
  assert.equal(backups(sc).length, 1);

  const db = openDb(profileDb(sc));
  assert.equal(count(db, 'series'), 6);
  assert.equal(count(db, 'genres'), 4);
  assert.equal(count(db, 'publishers'), 4);

  // s-alpha: matched by id; live metadata kept, progress max, log union, links appended
  let a = one(db, "SELECT * FROM series WHERE id='s-alpha'");
  assert.equal(a.title, 'アルファ');
  assert.equal(a.episodes_read, 9);
  assert.equal(a.status, 'completed');
  assert.equal(a.url, 'https://live/alpha');
  assert.equal(a.cover, 'live-alpha.jpg');
  assert.equal(a.last_release_date, '2026-01-01');
  assert.equal(a.schedule_type, 'weekly');
  assert.equal(a.schedule_day_of_week, 1);
  assert.equal(a.created_at, '2025-12-01T00:00:00.000Z');
  assert.equal(a.updated_at, '2026-03-01T00:00:00.000Z');
  assert.deepEqual(
    all(db, "SELECT genre_id FROM series_genres WHERE series_id='s-alpha' ORDER BY position").map(x => x.genre_id),
    ['g-action']
  );
  assert.deepEqual(
    all(db, "SELECT publisher_id FROM series_publishers WHERE series_id='s-alpha' ORDER BY position").map(x => x.publisher_id),
    ['p-pub-a'] // live publisher wins; imported publisher is ignored
  );
  assert.deepEqual(
    all(db, "SELECT reading_date FROM reading_log WHERE series_id='s-alpha' ORDER BY reading_date").map(x => x.reading_date),
    ['2026-01-01', '2026-01-10', '2026-02-02']
  );

  // s-beta: matched by normalized title+type despite different id; empty fields filled
  const b = one(db, "SELECT * FROM series WHERE id='s-beta'");
  assert.equal(b.title, 'Beta');
  assert.equal(b.episodes_read, 6);
  assert.equal(b.status, 'ongoing');
  assert.equal(b.url, 'https://import/beta');
  assert.equal(b.cover, 'import-beta.jpg');
  assert.equal(b.created_at, '2025-06-01T00:00:00.000Z');
  assert.equal(b.updated_at, '2026-02-01T00:00:00.000Z');
  assert.deepEqual(
    all(db, "SELECT reading_date FROM reading_log WHERE series_id='s-beta' ORDER BY reading_date").map(x => x.reading_date),
    ['2026-02-03']
  );
  assert.equal(count(db, "series WHERE id='s-beta-imp'"), 0);

  // Foo Bar manga matched full-width NFKC title; LN matched casefolded title
  const fm = one(db, "SELECT * FROM series WHERE id='s-foobar-manga'");
  assert.equal(fm.title, 'Foo Bar');
  assert.equal(fm.episodes_read, 4);
  assert.equal(fm.created_at, '2024-01-01T00:00:00.000Z');
  assert.equal(fm.updated_at, '2026-01-02T00:00:00.000Z');
  assert.deepEqual(
    all(db, "SELECT reading_date FROM reading_log WHERE series_id='s-foobar-manga'").map(x => x.reading_date),
    ['2026-03-01']
  );
  const fl = one(db, "SELECT * FROM series WHERE id='s-foobar-ln'");
  assert.equal(fl.title, 'Foo Bar');
  assert.equal(fl.episodes_read, 8);
  assert.equal(fl.created_at, '2024-04-01T00:00:00.000Z');
  assert.equal(fl.updated_at, '2026-01-02T00:00:00.000Z');
  assert.equal(count(db, "series WHERE id='s-fw'"), 0);
  assert.equal(count(db, "series WHERE id='s-foobar-ln-imp'"), 0);

  // live-only series untouched
  const lo = one(db, "SELECT * FROM series WHERE id='s-live-only'");
  assert.equal(lo.title, 'Live Only');
  assert.equal(lo.episodes_read, 10);
  assert.equal(lo.url, 'https://live/only');
  assert.deepEqual(
    all(db, "SELECT genre_id FROM series_genres WHERE series_id='s-live-only'").map(x => x.genre_id),
    ['g-old']
  );
  assert.deepEqual(
    all(db, "SELECT publisher_id FROM series_publishers WHERE series_id='s-live-only'").map(x => x.publisher_id),
    ['p-same']
  );

  // s-new added, with remapped/colliding genre ids and one publisher
  const n = one(db, "SELECT * FROM series WHERE id='s-new'");
  assert.equal(n.title, '新連載');
  assert.equal(n.episodes_read, 2);
  assert.equal(n.schedule_type, 'monthly_weekday');
  assert.equal(n.schedule_day_of_week, 3);
  assert.equal(n.schedule_week_of_month, 2);
  const newGenres = all(db, "SELECT genre_id FROM series_genres WHERE series_id='s-new' ORDER BY position").map(x => x.genre_id);
  assert.equal(newGenres.length, 2);
  assert.equal(newGenres[0], 'g-new');
  assert.notEqual(newGenres[1], 'g-old'); // id collision got a fresh id
  const collide = one(db, "SELECT * FROM genres WHERE id=?", newGenres[1]);
  assert.equal(collide.name, '新ジャンル');
  assert.equal(one(db, "SELECT name FROM genres WHERE id='g-old'").name, '旧ジャンル');
  assert.deepEqual(
    all(db, "SELECT publisher_id FROM series_publishers WHERE series_id='s-new' ORDER BY position").map(x => x.publisher_id),
    ['p-same']
  );
  assert.deepEqual(
    all(db, "SELECT reading_date FROM reading_log WHERE series_id='s-new' ORDER BY reading_date").map(x => x.reading_date),
    ['2026-04-01', '2026-04-02']
  );

  // taxonomy: name matches (NOCASE) keep live icon, empty icon filled, new rows added
  assert.equal(one(db, "SELECT icon FROM publishers WHERE name='出版社A'").icon, 'pub-a.png');
  assert.equal(one(db, "SELECT icon FROM publishers WHERE name='同名社'").icon, 'same.png');
  assert.equal(one(db, "SELECT icon FROM publishers WHERE name='空アイコン'").icon, 'filled.png');
  assert.equal(one(db, "SELECT icon FROM publishers WHERE name='新出版社'").icon, 'new.png');
  assert.equal(count(db, "genres WHERE name='アクション'"), 1);
  assert.equal(tableExists(db, '_export_assets'), false);
  db.close();

  // icons: missing files copied from source sibling assets, existing not overwritten
  assert.equal(fs.readFileSync(path.join(assetsDir(sc), 'new.png'), 'utf8'), 'KEEP');
  for (const name of ['filled.png', 'imp-a.png']) {
    assert.deepEqual(
      fs.readFileSync(path.join(assetsDir(sc), name)),
      fs.readFileSync(fixture(path.join('assets', 'publishers', name)))
    );
  }

  // second merge is a clean no-op
  r = runCli(['--merge', fixture('merge-source.db')], sc);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(),
    'merged: 0 added, 0 updated, 5 unchanged (0 genres, 0 publishers, 0 reading dates added)');
  const db2 = openDb(profileDb(sc));
  assert.equal(count(db2, 'series'), 6);
  assert.equal(count(db2, 'genres'), 4);
  assert.equal(count(db2, 'publishers'), 4);
  db2.close();
});

test('merge into an empty database adds everything', () => {
  const sc = scenario('merge-empty');
  seed(sc, 'empty.db');
  const r = runCli(['--merge', fixture('merge-source.db')], sc);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(),
    'merged: 5 added, 0 updated, 0 unchanged (3 genres, 4 publishers, 7 reading dates added)');

  const db = openDb(profileDb(sc));
  assert.equal(count(db, 'series'), 5);
  assert.equal(count(db, 'genres'), 3);
  assert.equal(count(db, 'publishers'), 4);
  assert.equal(count(db, 'reading_log'), 7);
  const a = one(db, "SELECT * FROM series WHERE id='s-alpha'");
  assert.equal(a.title, 'アルファ改');
  assert.equal(a.episodes_read, 9);
  const n = one(db, "SELECT * FROM series WHERE id='s-new'");
  assert.equal(n.title, '新連載');
  assert.deepEqual(
    all(db, "SELECT genre_id FROM series_genres WHERE series_id='s-new' ORDER BY position").map(x => x.genre_id),
    ['g-new', 'g-old'] // no collision on empty DB; positions follow import order
  );
  assert.deepEqual(
    all(db, "SELECT publisher_id FROM series_publishers WHERE series_id='s-new'").map(x => x.publisher_id),
    ['p-imp-same']
  );
  db.close();
});

test('export bundles publisher icons; import and merge materialize them', () => {
  // source profile with custom (fetched) icon bytes
  const srcSc = scenario('icons-src');
  seed(srcSc, 'live.db');
  fs.mkdirSync(assetsDir(srcSc), { recursive: true });
  fs.writeFileSync(path.join(assetsDir(srcSc), 'pub-a.png'), 'CUSTOM-A');
  fs.writeFileSync(path.join(assetsDir(srcSc), 'same.png'), 'CUSTOM-SAME');
  const out = path.join(srcSc.dir, 'bundle.db');
  let r = runCli(['--export', out], srcSc);
  assert.equal(r.status, 0, r.stderr);
  let ex = openDb(out);
  assert.equal(one(ex, "SELECT data FROM _export_assets WHERE name='pub-a.png'").data.toString(), 'CUSTOM-A');
  assert.equal(count(ex, '_export_assets'), 2);
  ex.close();

  // replace import into fresh profile -> icon files restored, bundle table stripped
  const tgt = scenario('icons-import');
  seed(tgt, 'empty.db');
  r = runCli(['--import', out], tgt);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.readFileSync(path.join(assetsDir(tgt), 'pub-a.png'), 'utf8'), 'CUSTOM-A');
  assert.equal(fs.readFileSync(path.join(assetsDir(tgt), 'same.png'), 'utf8'), 'CUSTOM-SAME');
  const tdb = openDb(profileDb(tgt));
  assert.equal(tableExists(tdb, '_export_assets'), false);
  tdb.close();

  // merge exported bundle -> missing icons written, existing file kept
  const mt = scenario('icons-merge');
  seed(mt, 'live.db');
  fs.mkdirSync(assetsDir(mt), { recursive: true });
  fs.writeFileSync(path.join(assetsDir(mt), 'pub-a.png'), 'KEEP-A');
  r = runCli(['--merge', out], mt);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.readFileSync(path.join(assetsDir(mt), 'pub-a.png'), 'utf8'), 'KEEP-A');
  assert.equal(fs.readFileSync(path.join(assetsDir(mt), 'same.png'), 'utf8'), 'CUSTOM-SAME');
  const mdb = openDb(profileDb(mt));
  assert.equal(tableExists(mdb, '_export_assets'), false);
  mdb.close();
});

test('export then replace-import round-trips all tables', () => {
  const a = scenario('roundtrip-a');
  seed(a, 'live.db');
  const exported = path.join(a.dir, 'live-export.db');
  let r = runCli(['--export', exported], a);
  assert.equal(r.status, 0, r.stderr);
  const before = dumpTables(profileDb(a));

  const b = scenario('roundtrip-b');
  seed(b, 'empty.db');
  r = runCli(['--import', exported], b);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'imported 5 series');
  const after = dumpTables(profileDb(b));

  assert.deepEqual(after, before);
});

test('corrupt and invalid databases are rejected without touching live data', () => {
  for (const bad of ['corrupt.db', 'missing-table.db']) {
    for (const mode of ['--merge', '--import']) {
      const sc = scenario(`reject-${mode.slice(2)}-${bad.replace('.db', '')}`);
      seed(sc, 'live.db');
      const r = runCli([mode, fixture(bad)], sc);
      assert.notEqual(r.status, 0, `${mode} ${bad} should fail`);
      assert.match(r.stderr, /failed:/);
      const db = openDb(profileDb(sc));
      assert.equal(count(db, 'series'), 5);
      assert.equal(one(db, "SELECT title FROM series WHERE id='s-alpha'").title, 'アルファ');
      assert.equal(count(db, 'genres'), 2);
      db.close();
      assert.equal(backups(sc).length, 0, `${mode} ${bad} must not create a backup`);
    }
  }
});
