// Pure-logic tests for js/data.js (+storage fmtDate) loaded in a vm sandbox
// with stubbed Store/Api. Run: node --test tests/
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadData(seed) {
  const writes = [];
  const sandbox = { console, setTimeout, clearTimeout, setInterval, clearInterval };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  // minimal fetch stub (api.js only calls it inside functions we stub out)
  sandbox.fetch = async () => { throw new Error('network disabled in tests'); };
  vm.createContext(sandbox);
  const run = f => vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8'), sandbox, { filename: f });
  run('api.js');
  run('storage.js');
  run('data.js');
  // stub Api writes: record + succeed
  sandbox.Api = {
    createSeries: async d => d, updateSeries: async (id, d) => ({ id, ...d }),
    deleteSeries: async () => ({}), createGenre: async n => ({ id: 'g-new', name: n }),
    updateGenre: async (id, name) => ({ id, name }), deleteGenre: async () => ({}),
    createPublisher: async n => ({ id: 't-new', name: n }), updatePublisher: async (id, name) => ({ id, name }),
    deletePublisher: async () => ({}),
    listSeries: async () => seed.series, listGenres: async () => seed.genres, listPublishers: async () => seed.publishers
  };
  sandbox.__seed = seed;
  sandbox.__apiStub = sandbox.Api;
  vm.runInContext('Store._data = __seed; Store.refresh = async () => true; Object.assign(Api, __apiStub);', sandbox);
  return { Data: vm.runInContext('Data', sandbox), writes };
}

const GENRES = [{ id: 'g1', name: 'アクション' }, { id: 'g2', name: 'ファンタジー' }];
const TAGS = [{ id: 't1', name: '長編' }, { id: 't2', name: '短編' }];
function series(over) {
  return {
    id: 's1', title: 'Test Quest', type: 'manga', url: '', cover: '', episodes_read: 3,
    genre_ids: ['g1'], publishers: ['t1'], status: 'ongoing',
    last_release_date: '2026-12-21', release_interval: 7,
    schedule_type: 'weekly', schedule_day_of_week: 0, schedule_week_of_month: null,
    reading_dates: ['2026-12-21'], created_at: '', updated_at: '', ...over
  };
}
function setup(list) { return loadData({ series: list, genres: GENRES, publishers: TAGS }); }

// 2026-12-21 is a Monday; 2026-12-28 is a Monday.
test('matchWorks: text search hits title, genre name, tag name', () => {
  const { Data } = setup([
    series({ id: 'a', title: 'Alpha' }),
    series({ id: 'b', title: 'Beta', genre_ids: ['g2'], publishers: [] })
  ]);
  assert.equal(Data.matchSeries(Data.getSeries(), { queryText: 'alp' }).length, 1);
  assert.equal(Data.matchSeries(Data.getSeries(), { queryText: 'ファンタジー' }).length, 1);
  assert.equal(Data.matchSeries(Data.getSeries(), { queryText: '長編' }).length, 1);
  assert.equal(Data.matchSeries(Data.getSeries(), { queryText: 'zzz' }).length, 0);
});

test('matchWorks: query syntax genre:/status:/type: incl. Japanese values', () => {
  const { Data } = setup([
    series({ id: 'a', type: 'manga', status: 'ongoing' }),
    series({ id: 'b', type: 'light_novel', status: 'paused', genre_ids: ['g2'] })
  ]);
  assert.deepEqual(Data.matchSeries(Data.getSeries(), { queryText: 'genre:ファンタジー' }).map(s => s.id), ['b']);
  assert.deepEqual(Data.matchSeries(Data.getSeries(), { queryText: 'status:中断' }).map(s => s.id), ['b']);
  assert.deepEqual(Data.matchSeries(Data.getSeries(), { queryText: 'type:ラノベ' }).map(s => s.id), ['b']);
});

test('matchWorks: genre chips are AND; publisher chip is a single exact match; sort by episodes', () => {
  const { Data } = setup([
    series({ id: 'a', episodes_read: 1, genre_ids: ['g1', 'g2'], publishers: ['t1'] }),
    series({ id: 'b', episodes_read: 9, genre_ids: ['g1'], publishers: ['t2'] })
  ]);
  assert.deepEqual(Data.matchSeries(Data.getSeries(), { genres: new Set(['g1', 'g2']) }).map(s => s.id), ['a']);
  assert.deepEqual(Data.matchSeries(Data.getSeries(), { publisher: 't1' }).map(s => s.id), ['a']);
  assert.deepEqual(Data.matchSeries(Data.getSeries(), { publisher: 't2' }).map(s => s.id), ['b']);
  assert.deepEqual(
    Data.matchSeries(Data.getSeries(), { sortBy: 'episodes', sortOrder: -1 }).map(s => s.id),
    ['b', 'a']);
});

test('schedule math: weekly next release is the next occurrence after today', () => {
  const { Data } = setup([]);
  const fmt = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const last = new Date(today); last.setDate(last.getDate() - 7);
  const dow = (last.getDay() + 6) % 7;
  const s = series({ last_release_date: fmt(last), schedule_day_of_week: dow, reading_dates: [] });
  // strictly-future projection: today+7 when today itself is a release day already read-cycle
  const expected = new Date(today); expected.setDate(expected.getDate() + 7);
  assert.equal(Data.getNextReleaseDate(s), fmt(expected));
  assert.equal(Data.isReleaseDay(s, fmt(today)), true);
  const off = new Date(today); off.setDate(off.getDate() + 1);
  assert.equal(Data.isReleaseDay(s, fmt(off)), false);
});

test('getScheduledDatesInRange: weekly excludes already-read dates; irregular empty', () => {
  const { Data } = setup([]);
  const w = series({});
  assert.deepEqual(Data.getScheduledDatesInRange(w, '2026-12-21', '2026-12-28'), ['2026-12-28']);
  assert.deepEqual(Data.getScheduledDatesInRange(series({ schedule_type: 'irregular' }), '2026-12-21', '2026-12-28'), []);
  assert.deepEqual(
    Data.getScheduledDatesInRange(series({ schedule_type: 'daily', reading_dates: ['2026-12-22'] }), '2026-12-21', '2026-12-23'),
    ['2026-12-21', '2026-12-23']);
});

test('monthly-weekday projection lands on the nth weekday', () => {
  const { Data } = setup([]);
  // 2nd Tuesday (dow=1) of Dec 2026 is the 8th
  const s = series({ schedule_type: 'monthly_weekday', schedule_day_of_week: 1, schedule_week_of_month: 2, reading_dates: [] });
  assert.deepEqual(Data.getScheduledDatesInRange(s, '2026-12-01', '2026-12-31'), ['2026-12-08']);
});

test('logRead: bumps episodes, logs date once, re-anchors weekday', async () => {
  const s = series({});
  const { Data } = setup([s]);
  const origUpdate = Data.updateSeries.bind(Data);
  let sent = null;
  Data.updateSeries = async (id, updates) => { sent = updates; return origUpdate(id, updates); };
  await Data.logRead('s1', 2, '2026-12-22'); // Tuesday
  assert.equal(sent.episodes_read, 5);
  assert.equal(sent.last_release_date, '2026-12-22');
  assert.equal(sent.schedule_day_of_week, 1); // Tue re-anchor
  assert.deepEqual(sent.reading_dates, ['2026-12-21', '2026-12-22']);
  // same date again: episodes still bump, date not duplicated
  await Data.logRead('s1', 1, '2026-12-22');
  assert.equal(sent.episodes_read, 4); // stubbed cache unchanged (3) + 1
  assert.deepEqual(sent.reading_dates, ['2026-12-21', '2026-12-22']);
});

test('untickRead: removes only the log entry, no-op returns false', async () => {
  const s = series({});
  const { Data } = setup([s]);
  assert.equal(await Data.untickRead('s1', '2026-12-25'), false);
  let sent = null;
  Data.updateSeries = async (id, updates) => { sent = updates; return true; };
  assert.equal(await Data.untickRead('s1', '2026-12-21'), true);
  assert.deepEqual(sent.reading_dates, []);
  assert.equal(sent.episodes_read, undefined); // never touches episodes
});

test('formatSchedulePattern', () => {
  const { Data } = setup([]);
  assert.equal(Data.formatSchedulePattern(series({ schedule_type: 'weekly', schedule_day_of_week: 0 })), '毎週月曜日');
  assert.equal(Data.formatSchedulePattern(series({ schedule_type: 'daily' })), '毎日');
  assert.equal(Data.formatSchedulePattern(series({ schedule_type: 'irregular' })), '不定期');
  assert.equal(Data.formatSchedulePattern(series({ schedule_type: 'monthly_weekday', schedule_day_of_week: 4, schedule_week_of_month: 3 })), '第3金曜日');
});
