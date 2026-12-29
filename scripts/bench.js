// Micro-benchmarks: data pipeline (matchWorks) scaling + DB assemble/write.
// Usage: node scripts/bench.js   (results also recorded in BENCHMARKS.md)
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

function timeit(label, fn, runs = 5) {
  fn(); // warmup
  const times = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    fn();
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  console.log(`${label.padEnd(46)} median ${times[2].toFixed(2)}ms  min ${times[0].toFixed(2)}ms`);
  return times[2];
}

// --- load frontend data.js in vm (same harness as tests/data.test.js) ---
const sandbox = { console, setTimeout, clearTimeout, setInterval, clearInterval };
sandbox.window = sandbox;
sandbox.fetch = async () => { throw new Error('offline'); };
vm.createContext(sandbox);
for (const f of ['api.js', 'storage.js', 'data.js'])
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8'), sandbox, { filename: f });
const Data = vm.runInContext('Data', sandbox);

const GENRES = [{ id: 'g1', name: 'アクション' }, { id: 'g2', name: 'ファンタジー' }];
function genSeries(n) {
  return Array.from({ length: n }, (_, i) => ({
    id: 's' + i, title: `Series ${i} テスト`, type: i % 5 ? 'manga' : 'light_novel', url: '', cover: '',
    episodes_read: i % 100, genre_ids: [i % 2 ? 'g1' : 'g2'], tags: [],
    status: ['ongoing', 'paused', 'completed'][i % 3],
    last_release_date: '2026-12-21', release_interval: 7,
    schedule_type: 'weekly', schedule_day_of_week: i % 7, schedule_week_of_month: null,
    reading_dates: ['2026-12-21', '2026-12-22'], created_at: '', updated_at: ''
  }));
}

console.log('== matchSeries (pure filter pipeline) ==');
for (const n of [52, 1000, 10000]) {
  const list = genSeries(n);
  sandbox.__list = list;
  vm.runInContext(`Store._data = { series: __list, genres: ${JSON.stringify(GENRES)}, tags: [] };`, sandbox);
  timeit(`matchSeries n=${n} (no filter)`, () => Data.matchSeries(list, {}));
  timeit(`matchSeries n=${n} (text+status filter)`, () => Data.matchSeries(list, { queryText: 'test', status: 'ongoing' }));
  timeit(`nextReleaseState x${n}`, () => { for (const s of list) Data.nextReleaseState(s); });
}

// --- DB assemble on a temp copy of the real DB ---
console.log('\n== DB (temp copy of yoyomi.db) ==');
const Database = require('better-sqlite3');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-bench-'));
const copy = path.join(tmp, 'bench.db');
const src = new Database(path.join(__dirname, '..', 'yoyomi.db'), { readonly: true });
src.backup(copy).then(() => {
  src.close();
  process.env.READING_MANAGER_DB = copy;
  delete require.cache[require.resolve('../db')];
  const db = require('../db');
  timeit('getSeries assemble (52 rows)', () => db.getSeries());
  const one = db.getSeries()[0];
  timeit('updateSeries (junction replace)', () => db.updateSeries(one.id, { episodes_read: one.episodes_read }));
  console.log(`\n(temp db: ${copy})`);
});
