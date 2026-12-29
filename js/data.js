// Calendar-day difference (b − a) for YYYY-MM-DD strings. Local-midnight
// both ends, rounded, so DST days (23/25 h) count as one calendar day.
function dayDiff(a, b) {
  return Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000);
}

const Data = {
  getSeries() {
    return Store.load().series;
  },

  getSeriesById(id) {
    return this.getSeries().find(w => w.id === id);
  },

  // Shared write path: call the adapter (throws on failure), refresh only the
  // slice the write touched, and report failure as null — never masquerade a
  // dead server as an empty list.
  async _write(apiCall, slice) {
    try {
      const value = await apiCall();
      await Store.refresh(slice);
      return value;
    } catch (err) {
      console.error('write:', err.message);
      return null;
    }
  },

  async addSeries(d) {
    return this._write(() => Api.createSeries(d), 'series');
  },

  async updateSeries(id, updates) {
    if (!updates || typeof updates !== 'object') {
      throw new Error('Invalid updates data');
    }
    return this._write(() => Api.updateSeries(id, updates), 'series');
  },

  async deleteSeries(id) {
    return this._write(() => Api.deleteSeries(id), 'series');
  },

  // One atomic "read n chapters on a date": episodes += n, last-release = date,
  // re-anchor the weekday for weekly/biweekly, and log the date. Single updateSeries
  // round-trip; the check-today guard folds in here (no duplicate log entries).
  async logRead(id, n, dateStr) {
    const series = this.getSeriesById(id);
    if (!series) return null;
    const date = dateStr || fmtDate(new Date());
    const updates = { episodes_read: (series.episodes_read || 0) + n, last_release_date: date };
    if (series.schedule_type === 'weekly' || series.schedule_type === 'biweekly') {
      updates.schedule_day_of_week = (new Date(date + 'T00:00:00').getDay() + 6) % 7;
    }
    if (!(series.reading_dates || []).includes(date)) {
      updates.reading_dates = [...(series.reading_dates || []), date];
    }
    return this.updateSeries(id, updates);
  },

  // Remove only the reading-log entry — episodes/last-release are NOT rolled back.
  // Returns false when there is nothing to untick (no log entry / unknown series).
  async untickRead(id, dateStr) {
    const series = this.getSeriesById(id);
    if (!series || !(series.reading_dates || []).includes(dateStr)) return false;
    return this.updateSeries(id, { reading_dates: series.reading_dates.filter(d => d !== dateStr) });
  },

  getSeriesByDate(dateStr) {
    return this.getSeries().filter(w => w.reading_dates.includes(dateStr));
  },

  getSeriesReadToday() {
    const today = fmtDate(new Date());
    return this.getSeriesByDate(today);
  },

  getGenres() {
    return Store.load().genres;
  },

  getGenre(id) {
    return this.getGenres().find(g => g.id === id);
  },

  async addGenre(name) {
    return this._write(() => Api.createGenre(name), 'genres');
  },

  async updateGenre(id, name) {
    return this._write(() => Api.updateGenre(id, name), 'genres');
  },

  async deleteGenre(id) {
    const inUse = this.genreInUse(id);
    if (inUse) return false;
    return this._write(() => Api.deleteGenre(id), 'genres');
  },

  genreInUse(id) {
    return Store.load().series.some(w => (w.genre_ids || []).includes(id));
  },

  genreName(id) {
    const g = this.getGenre(id);
    return g ? g.name : '不明';
  },

  getPublishers() {
    return Store.load().publishers;
  },

  getPublisher(id) {
    return this.getPublishers().find(t => t.id === id);
  },

  async addPublisher(name, icon = '') {
    return this._write(() => Api.createPublisher(name, icon), 'publishers');
  },

  async updatePublisher(id, name, icon) {
    return this._write(() => Api.updatePublisher(id, name, icon), 'publishers');
  },

  async deletePublisher(id) {
    return this._write(() => Api.deletePublisher(id), 'publishers');
  },

  publisherName(id) {
    const t = this.getPublisher(id);
    return t ? t.name : '不明';
  },

  getSchedInterval(type) {
    if (type === 'daily') return 1;
    if (type === 'weekly') return 7;
    if (type === 'biweekly') return 14;
    if (type === 'monthly_weekday') return 30;
    return 0;
  },

  calcLastReleaseDate(type, dayOfWeek, weekOfMonth) {
    if (!type || type === 'irregular') return '';
    const today = new Date(); today.setHours(0, 0, 0, 0);
    if (type === 'daily') {
      const d = new Date(today);
      d.setDate(d.getDate() - 1);
      return fmtDate(d);
    }
    if (type === 'weekly' || type === 'biweekly') {
      if (dayOfWeek < 0) return '';
      const jsToday = (today.getDay() + 6) % 7;
      const diff = (jsToday - dayOfWeek + 7) % 7;
      const d = new Date(today);
      d.setDate(d.getDate() - (diff === 0 ? 7 : diff));
      return fmtDate(d);
    }
    if (type === 'monthly_weekday') {
      if (dayOfWeek < 0 || !weekOfMonth) return '';
      for (let i = 0; i < 13; i++) {
        const y = today.getFullYear();
        const m = today.getMonth() - i;
        const date = this.getNthWeekdayDate(y, m, dayOfWeek, weekOfMonth);
        if (date && date <= today) return fmtDate(date);
      }
      return '';
    }
    return '';
  },

  getNthWeekdayDate(year, month, dayOfWeek, weekOfMonth) {
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const firstDow = (new Date(year, month, 1).getDay() + 6) % 7;
    let target = 1 + (dayOfWeek - firstDow + 7) % 7;
    target += (weekOfMonth - 1) * 7;
    if (target <= daysInMonth) return new Date(year, month, target);
    return null;
  },

  formatSchedulePattern(series) {
    const days = ['月', '火', '水', '木', '金', '土', '日'];
    const weeks = ['第1', '第2', '第3', '第4'];
    if (series.schedule_type === 'irregular' || (!series.schedule_type && !series.release_interval)) return '不定期';
    if (series.schedule_type === 'daily') return '毎日';
    if (series.schedule_type === 'weekly' && series.schedule_day_of_week >= 0)
      return `毎週${days[series.schedule_day_of_week]}曜日`;
    if (series.schedule_type === 'biweekly' && series.schedule_day_of_week >= 0)
      return `隔週${days[series.schedule_day_of_week]}曜日`;
    if (series.schedule_type === 'monthly_weekday' && series.schedule_day_of_week >= 0 && series.schedule_week_of_month > 0)
      return `${weeks[series.schedule_week_of_month - 1] || ''}${days[series.schedule_day_of_week]}曜日`;
    if (series.release_interval) return series.release_interval + '日ごと';
    return '不定期';
  },

  // ponytail: interval-only fallback removed — UI always writes schedule_type+release_interval together
  getNextReleaseDate(series) {
    if (!series.schedule_type || series.schedule_type === 'irregular') return null;
    const lastDate = series.last_release_date || this.calcLastReleaseDate(series.schedule_type, series.schedule_day_of_week, series.schedule_week_of_month || 0);
    if (!lastDate) return null;
    const interval = this.getSchedInterval(series.schedule_type);
    const d = new Date(lastDate); d.setHours(0, 0, 0, 0);
    if (series.schedule_type === 'monthly_weekday') {
      while (d <= new Date().setHours(0,0,0,0)) d.setMonth(d.getMonth() + 1);
      return fmtDate(this.getNthWeekdayDate(d.getFullYear(), d.getMonth(), series.schedule_day_of_week, series.schedule_week_of_month));
    }
    const now = new Date(); now.setHours(0, 0, 0, 0);
    while (d <= now) d.setDate(d.getDate() + interval);
    return fmtDate(d);
  },

  async syncScheduleDates() {
    const series = this.getSeries();
    const now = new Date(); now.setHours(0, 0, 0, 0);
    const today = fmtDate(now);
    let changed = false;
    const updates = [];
    series.forEach(w => {
      if (!w.last_release_date || !w.release_interval || w.release_interval <= 0) return;
      if (w.schedule_type === 'irregular') return;
      if (w.schedule_type === 'daily') {
        if (w.last_release_date !== today) { updates.push({ id: w.id, last_release_date: today }); changed = true; }
        return;
      }
      const d = new Date(w.last_release_date); d.setHours(0, 0, 0, 0);
      let adv = false;
      while (d <= now) { d.setDate(d.getDate() + w.release_interval); adv = true; }
      if (adv) {
        d.setDate(d.getDate() - w.release_interval);
        const newLast = fmtDate(d);
        if (newLast !== w.last_release_date) { updates.push({ id: w.id, last_release_date: newLast }); changed = true; }
      }
    });
    // Batch update all changed series
    for (const u of updates) {
      await this.updateSeries(u.id, { last_release_date: u.last_release_date });
    }
  },

  // The single derived release answer. Views stopped re-deriving "next + days away":
  // they used to round/ceil milliseconds independently and disagreed (本日 vs 1日).
  nextReleaseState(series) {
    const next = this.getNextReleaseDate(series);
    return { next, daysUntil: next ? dayDiff(fmtDate(new Date()), next) : null };
  },

  // Inclusive "is date a release day" — delegates to the range projection (the same
  // geometry calendar dots use). The strictly-future projection can never answer "today",
  // which is why 本日更新 always read 0.
  isReleaseDay(series, dateStr) {
    return this.getScheduledDatesInRange(series, dateStr, dateStr).length > 0;
  },

  // ponytail: interval-only fallback removed — UI always writes schedule_type+release_interval together
  getScheduledDatesInRange(series, startDate, endDate) {
    if (!series.schedule_type || series.schedule_type === 'irregular') return [];
    const dates = [];
    const start = new Date(startDate);
    const end = new Date(endDate);

    if (series.schedule_type === 'daily') {
      const d = new Date(start);
      while (d <= end) {
        const ds = fmtDate(d);
        if (!series.reading_dates.includes(ds)) dates.push(ds);
        d.setDate(d.getDate() + 1);
      }
      return dates;
    }

    if (series.schedule_type === 'weekly' || series.schedule_type === 'biweekly') {
      if (series.schedule_day_of_week < 0) return [];
      const step = series.schedule_type === 'weekly' ? 7 : 14;
      const cur = new Date(start);
      const curDow = (cur.getDay() + 6) % 7;
      const diff = (series.schedule_day_of_week - curDow + 7) % 7;
      cur.setDate(cur.getDate() + diff);
      while (cur <= end) {
        const ds = fmtDate(cur);
        if (!series.reading_dates.includes(ds)) dates.push(ds);
        cur.setDate(cur.getDate() + step);
      }
      return dates;
    }

    if (series.schedule_type === 'monthly_weekday') {
      if (series.schedule_day_of_week < 0 || !series.schedule_week_of_month) return [];
      const cur = new Date(start);
      cur.setDate(1);
      while (cur <= end) {
        const date = this.getNthWeekdayDate(cur.getFullYear(), cur.getMonth(), series.schedule_day_of_week, series.schedule_week_of_month);
        if (date) {
          const ds = fmtDate(date);
          if (ds >= startDate && !series.reading_dates.includes(ds)) dates.push(ds);
        }
        cur.setMonth(cur.getMonth() + 1);
      }
      return dates;
    }

    return dates;
  },

  // ── Query / filter pipeline (pure — the DOM calls this and draws the result) ──
  // Maps UI/よみ tokens to internal keys.
  valueMap: {
    'ongoing': 'ongoing', '進行中': 'ongoing',
    'paused': 'paused', '中断': 'paused',
    'completed': 'completed', '終了': 'completed',
    'manga': 'manga', '漫画': 'manga',
    'light_novel': 'light_novel', 'ラノベ': 'light_novel',
  },

  // Parse "genre:X status:Y type:Z" tokens from raw search text → {type, status, genres:Set}
  parseQuery(query) {
    const filters = {};
    if (!query) return filters;
    const re = /(\w+):([^:\s]+)/gi;
    let m;
    while ((m = re.exec(query)) !== null) {
      const key = m[1].toLowerCase();
      const val = m[2];
      if (key === 'genre') {
        const found = this.getGenres().find(g => g.name === val);
        if (found) {
          filters.genres = filters.genres || new Set();
          filters.genres.add(found.id);
        }
      } else if (key === 'status') {
        filters.status = this.valueMap[val] || val;
      } else if (key === 'type') {
        filters.type = this.valueMap[val] || val;
      }
    }
    return filters;
  },

  // Filter + sort a series list, purely. state: { queryText, type, status, genres:Set,
  // publishers:Set, sortBy, sortOrder }. Query tokens, chip singles and multi-select AND all
  // apply here so the trickiest logic in the app is testable without a DOM.
  matchSeries(series, state) {
    let filtered = series;
    const queryText = (state.queryText || '').toLowerCase().trim();
    const parsed = this.parseQuery(queryText);

    if (queryText) {
      // strip query-syntax keywords before text-matching title / genre names / tag names
      const searchText = queryText.replace(/\b(genre|status|type):[^:\s]+\s*/gi, '').trim();
      if (searchText) {
        filtered = filtered.filter(w =>
          w.title.toLowerCase().includes(searchText) ||
          (w.genre_ids || []).some(id => this.genreName(id).toLowerCase().includes(searchText)) ||
          (w.publishers || []).some(tId => this.publisherName(tId).toLowerCase().includes(searchText))
        );
      }
    }
    if (parsed.type) filtered = filtered.filter(w => w.type === parsed.type);
    if (parsed.status) filtered = filtered.filter(w => w.status === parsed.status);
    if (parsed.genres) filtered = filtered.filter(w => (w.genre_ids || []).some(id => parsed.genres.has(id)));

    // chip-based single selects
    if (state.type) filtered = filtered.filter(w => w.type === state.type);
    if (state.status) filtered = filtered.filter(w => w.status === state.status);

    // multi-select genre/tag — AND semantics across all selected
    const genreSet = state.genres || new Set();
    if (genreSet.size > 0) {
      filtered = filtered.filter(w => [...genreSet].every(id => (w.genre_ids || []).includes(id)));
    }
    const tagSet = state.publishers || new Set();
    if (tagSet.size > 0) {
      filtered = filtered.filter(w => [...tagSet].every(id => (w.publishers || []).includes(id)));
    }

    const { sortBy = 'title', sortOrder = 1 } = state;
    filtered.sort((a, b) => {
      let va, vb;
      if (sortBy === 'title') { va = a.title.toLowerCase(); vb = b.title.toLowerCase(); }
      else if (sortBy === 'type') { va = a.type; vb = b.type; }
      else if (sortBy === 'episodes') { va = a.episodes_read; vb = b.episodes_read; }
      else if (sortBy === 'status') { va = a.status; vb = b.status; }
      else return 0;
      return va < vb ? -sortOrder : va > vb ? sortOrder : 0;
    });
    return filtered;
  }
};
