// Heap-growth check (separate from fast suite): node --expose-gc --test tests/leak.test.js
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-leak-test-'));
process.env.READING_MANAGER_DB = path.join(tmp, 'test.db');
const db = require('../db');

test('no accumulating heap growth over repeated assemble/update cycles', () => {
  if (!global.gc) throw new Error('run with --expose-gc');
  const g = db.createGenre('アクション').id;
  const s = db.createSeries({ title: 'Leak Loop', type: 'manga', genre_ids: [g], reading_dates: ['2026-01-01'] });

  for (let i = 0; i < 200; i++) db.getSeries(); // warmup
  global.gc();
  const before = process.memoryUsage().heapUsed;
  for (let i = 0; i < 10000; i++) {
    db.getSeries();
    if (i % 10 === 0) db.updateSeries(s.id, { episodes_read: i });
  }
  global.gc(); global.gc();
  const growth = process.memoryUsage().heapUsed - before;
  console.log(`heap growth over 10k cycles: ${(growth / 1024 / 1024).toFixed(2)}MB`);
  assert.ok(growth < 5 * 1024 * 1024, `heap grew ${(growth / 1024 / 1024).toFixed(2)}MB`);
});
