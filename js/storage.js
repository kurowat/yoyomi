function fmtDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

let _serverCheckInterval = null;
function startServerCheck() {
  const el = document.querySelector('.server-status');
  if (!el) return;
  async function check() {
    el.innerHTML = '<span class="dot yellow"></span>確認中...';
    try {
      const ok = await Api.health();
      el.innerHTML = ok
        ? '<span class="dot green"></span>接続中'
        : '<span class="dot red"></span>未接続';
    } catch {
      el.innerHTML = '<span class="dot red"></span>未接続';
    }
  }
  check();
  _serverCheckInterval = setInterval(check, 15000);
}

const Store = {
  _data: null,

  // Re-fetch data from the API and update the cache. A slice ('series' | 'genres'
  // | 'publishers') refreshes only that resource; no argument refreshes all three.
  // Returns whether the fetch actually succeeded — a failure keeps the existing
  // cache and never reports a dead server as an empty list.
  async refresh(slice) {
    try {
      if (!this._data) this._data = { series: [], genres: [], publishers: [] };
      if (slice === 'series') { this._data.series = await Api.listSeries(); }
      else if (slice === 'genres') { this._data.genres = await Api.listGenres(); }
      else if (slice === 'publishers') { this._data.publishers = await Api.listPublishers(); }
      else {
        const [series, genres, publishers] = await Promise.all([
          Api.listSeries(),
          Api.listGenres(),
          Api.listPublishers()
        ]);
        this._data = { series, genres, publishers };
      }
      return true;
    } catch {
      // Keep existing cache (or this._data stays the empty seed) if the fetch fails
      return false;
    }
  },

  // init = first full refresh + its success flag (server-down → false)
  async init() {
    return this.refresh();
  },

  load() {
    if (!this._data) this._data = { series: [], genres: [], publishers: [] };
    return this._data;
  }
};
