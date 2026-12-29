// API contract tests: spawn server.js against a temp DB on a random free port.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-api-test-'));
const DB = path.join(tmp, 'test.db');
let port, child, base;

function freePort() {
  return new Promise((res, rej) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => res(p)); });
    srv.on('error', rej);
  });
}

before(async () => {
  port = await freePort();
  base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(port), READING_MANAGER_DB: DB },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(base + '/api/health'); if (r.ok) return; } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('server did not start');
});

after(() => { if (child) child.kill('SIGTERM'); });

async function j(method, p, body) {
  const r = await fetch(base + p, body === undefined ? { method } : {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

test('health + empty lists', async () => {
  assert.deepEqual((await j('GET', '/api/series')).body, { series: [] });
  assert.deepEqual((await j('GET', '/api/genres')).body, { genres: [] });
});

test('series CRUD round-trip with junctions', async () => {
  const g = (await j('POST', '/api/genres', { name: 'アクション' })).body.genre;
  const p1 = (await j('POST', '/api/publishers', { name: '出版社1' })).body.publisher;
  const p2 = (await j('POST', '/api/publishers', { name: '出版社2' })).body.publisher;
  const created = await j('POST', '/api/series', {
    title: 'API Test', type: 'manga', genre_ids: [g.id], publishers: [p1.id, p2.id],
    schedule_type: 'weekly', schedule_day_of_week: 0, reading_dates: ['2026-12-21']
  });
  assert.equal(created.status, 201);
  const s = created.body.series;
  assert.deepEqual(s.genre_ids, [g.id]);
  assert.deepEqual(s.publishers, [p1.id]); // only one publisher per series
  assert.equal(s.release_interval, 7);

  const got = await j('GET', `/api/series/${s.id}`);
  assert.equal(got.body.series.title, 'API Test');

  const upd = await j('PUT', `/api/series/${s.id}`, { episodes_read: 2, genre_ids: [] });
  assert.equal(upd.body.series.episodes_read, 2);
  assert.deepEqual(upd.body.series.genre_ids, []);

  const missing = await j('GET', '/api/series/nope');
  assert.equal(missing.status, 404);

  const del = await j('DELETE', `/api/series/${s.id}`);
  assert.equal(del.body.ok, true);
  assert.equal((await j('GET', `/api/series/${s.id}`)).status, 404);
});

test('page served at / and /reading', async () => {
  for (const p of ['/', '/reading']) {
    const r = await fetch(base + p);
    assert.equal(r.status, 200);
    assert.match(await r.text(), /読書管理/);
  }
});
