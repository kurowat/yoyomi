const Calendar = {
  year: new Date().getFullYear(),
  month: new Date().getMonth(),
  selectedDate: null,

  monthNames: [
    '1月', '2月', '3月', '4月', '5月', '6月',
    '7月', '8月', '9月', '10月', '11月', '12月'
  ],
  _bound: false,

  init() {
    this.selectedDate = fmtDate(new Date());
    this.bindOnce();
    this.render();
  },

  // One delegated listener on the grid (survives innerHTML re-renders):
  // click selects a day; arrow keys move the selection by day/week.
  bindOnce() {
    if (this._bound) return;
    this._bound = true;
    const grid = document.getElementById('calendar-grid');
    grid.addEventListener('click', e => {
      const cell = e.target.closest('[data-date]');
      if (cell) this.selectDate(cell.dataset.date);
    });
    grid.addEventListener('keydown', e => {
      const cell = e.target.closest('[data-date]');
      if (!cell) return;
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
      if (!step) return;
      e.preventDefault();
      const d = new Date(cell.dataset.date + 'T00:00:00');
      d.setDate(d.getDate() + step);
      this.selectDate(fmtDate(d), true);
    });
  },

  render() {
    this.renderGrid();
    this.renderHeader();
    if (this.selectedDate) this.renderDayDetail(this.selectedDate);
    else this.renderEmptyDetail();
  },

  renderHeader() {
    document.getElementById('calendar-title').textContent =
      `${this.year}年 ${this.monthNames[this.month]}`;
  },

  // Select a date; if it falls outside the visible month, flip the view there.
  selectDate(dateStr, focus = false) {
    const d = new Date(dateStr + 'T00:00:00');
    this.selectedDate = dateStr;
    if (d.getFullYear() !== this.year || d.getMonth() !== this.month) {
      this.year = d.getFullYear();
      this.month = d.getMonth();
      this.render();
    } else {
      const grid = document.getElementById('calendar-grid');
      grid?.querySelectorAll('.calendar-day.selected').forEach(el => el.classList.remove('selected'));
      grid?.querySelector(`[data-date="${dateStr}"]`)?.classList.add('selected');
      this.renderDayDetail(dateStr);
    }
    if (focus) document.querySelector(`#calendar-grid [data-date="${dateStr}"]`)?.focus();
  },

  renderGrid() {
    const grid = document.getElementById('calendar-grid');
    const todayStr = fmtDate(new Date());

    const firstDay = new Date(this.year, this.month, 1);
    const startOffset = (firstDay.getDay() + 6) % 7; // Monday-first
    const cellStart = new Date(firstDay);
    cellStart.setDate(1 - startOffset);
    const cellEnd = new Date(cellStart);
    cellEnd.setDate(cellStart.getDate() + 41);

    const allSeries = Data.getSeries();
    const readingCounts = {};
    const scheduleDates = new Set();
    const rangeStart = fmtDate(cellStart), rangeEnd = fmtDate(cellEnd);
    allSeries.forEach(s => {
      s.reading_dates.forEach(d => { readingCounts[d] = (readingCounts[d] || 0) + 1; });
      if (s.status !== 'completed') Data.getScheduledDatesInRange(s, rangeStart, rangeEnd).forEach(d => scheduleDates.add(d));
    });

    const weekdays = ['月', '火', '水', '木', '金', '土', '日'];
    let html = weekdays.map((d, i) =>
      `<div class="calendar-weekday${i === 5 ? ' is-sat' : i === 6 ? ' is-sun' : ''}">${d}</div>`).join('');

    for (let i = 0; i < 42; i++) {
      const dateObj = new Date(cellStart);
      dateObj.setDate(cellStart.getDate() + i);
      const dateStr = fmtDate(dateObj);
      const inMonth = dateObj.getMonth() === this.month;
      const jsDay = dateObj.getDay();
      const readings = readingCounts[dateStr] || 0;
      const hasSchedule = scheduleDates.has(dateStr);

      const classes = ['calendar-day'];
      if (!inMonth) classes.push('other-month');
      if (jsDay === 6) classes.push('is-sat');
      if (jsDay === 0) classes.push('is-sun');
      if (dateStr === todayStr) classes.push('today');
      if (dateStr === this.selectedDate) classes.push('selected');

      const foot = (readings > 0 || hasSchedule)
        ? `<span class="calendar-day-foot">${readings > 0 ? `<span class="calendar-day-count">${readings}件</span>` : ''}${hasSchedule ? '<span class="dot dot-schedule"></span>' : ''}</span>`
        : '';

      const label = `${dateStr}${readings > 0 ? ` 読書記録${readings}件` : ''}${hasSchedule ? ' 更新予定あり' : ''}`;
      html += `<button type="button" class="${classes.join(' ')}" data-date="${dateStr}" aria-label="${label}"><span class="calendar-day-num">${dateObj.getDate()}</span>${foot}</button>`;
    }

    grid.innerHTML = html;
    this.renderSummary(readingCounts, scheduleDates);
  },

  // Slim stats strip (replaces the old bar chart, which duplicated the grid)
  renderSummary(readingCounts, scheduleDates) {
    const container = document.getElementById('calendar-summary');
    if (!container) return;
    const prefix = `${this.year}-${String(this.month + 1).padStart(2, '0')}`;
    const daysInMonth = new Date(this.year, this.month + 1, 0).getDate();
    let total = 0, active = 0;
    for (let d = 1; d <= daysInMonth; d++) {
      const c = readingCounts[fmtDate(new Date(this.year, this.month, d))] || 0;
      if (c > 0) { total += c; active++; }
    }
    const schedDays = [...scheduleDates].filter(d => d.startsWith(prefix)).length;
    const stat = (v, label) =>
      `<div class="calendar-summary-stat"><span class="calendar-summary-stat-value">${v}</span><span class="calendar-summary-stat-label">${label}</span></div>`;
    container.innerHTML = `<div class="calendar-summary">${stat(total, '読書合計')}${stat(active, '読書日数')}${stat(schedDays, '更新予定日数')}</div>`;
  },

  async logOnDate(id, dateStr) {
    await Data.logRead(id, 1, dateStr);
    this.render();
  },

  async untick(dateStr, id) {
    await Data.untickRead(id, dateStr);
    this.render();
  },

  _coverHtml(s) {
    window.__coverPh[s.id] = coverPlaceholderHtml(s.title || '');
    return s.cover
      ? `<img class="calendar-detail-cover-img" src="${Series.esc(s.cover)}" alt="" loading="lazy" decoding="async" onerror="__coverFallback(this,'${s.id}')">`
      : window.__coverPh[s.id];
  },

  _itemHtml(s, dateStr, kind) {
    const genres = (s.genre_ids || []).map(id => Series.esc(Data.genreName(id))).join(', ');
    const action = kind === 'read'
      ? `<button class="btn-url" onclick="Calendar.untick('${dateStr}','${s.id}')" title="この日の記録を取り消す" aria-label="取り消す">${Icon.get('undo')}</button>`
      : `<button class="btn btn-sm btn-primary" onclick="Calendar.logOnDate('${s.id}','${dateStr}')">読む</button>`;
    const meta = kind === 'read'
      ? `${s.type === 'manga' ? '漫画' : 'ライトノベル'} · ${genres} · ${s.episodes_read}話`
      : `${s.type === 'manga' ? '漫画' : 'ライトノベル'} · ${Series.esc(Data.formatSchedulePattern(s))}`;
    return `<div class="calendar-detail-item ${s.type}${kind === 'release' ? ' release' : ''}">
      <div class="calendar-detail-cover">${this._coverHtml(s)}</div>
      <div class="calendar-detail-item-info">
        <div class="calendar-detail-item-title">${Series.esc(s.title)}</div>
        <div class="calendar-detail-item-meta">${meta}</div>
      </div>
      <div class="calendar-detail-item-actions">${action}</div>
    </div>`;
  },

  renderDayDetail(dateStr) {
    const container = document.getElementById('day-detail');
    const read = Data.getSeriesByDate(dateStr);
    const releasing = Data.getSeries().filter(s => s.status !== 'completed' && Data.isReleaseDay(s, dateStr));

    const d = new Date(dateStr + 'T00:00:00');
    const wd = ['月', '火', '水', '木', '金', '土', '日'][(d.getDay() + 6) % 7];
    const todayStr = fmtDate(new Date());
    const diff = Math.round((d - new Date(todayStr + 'T00:00:00')) / 86400000);
    const rel = diff === 0 ? '今日' : diff === -1 ? '昨日' : diff === 1 ? '明日' : '';

    let body = '';
    if (read.length === 0 && releasing.length === 0) {
      body = `<div class="calendar-detail-empty">${Icon.get('book')}<p>この日の記録はありません<br>カレンダーから日付を選んでください</p></div>`;
    } else {
      if (read.length)
        body += `<div class="calendar-detail-section-title">読んだ作品 · ${read.length}件</div><div class="calendar-detail-items">${read.map(s => this._itemHtml(s, dateStr, 'read')).join('')}</div>`;
      if (releasing.length)
        body += `<div class="calendar-detail-section-title">更新予定 · ${releasing.length}件</div><div class="calendar-detail-items">${releasing.map(s => this._itemHtml(s, dateStr, 'release')).join('')}</div>`;
    }

    container.innerHTML = `<div class="calendar-detail">
      <div class="calendar-detail-head">
        <span class="calendar-detail-date">${d.getMonth() + 1}月${d.getDate()}日（${wd}）</span>
        ${rel ? `<span class="calendar-detail-rel">${rel}</span>` : ''}
        <span class="calendar-detail-count">${read.length}件読了</span>
      </div>
      ${body}
    </div>`;
  },

  renderEmptyDetail() {
    document.getElementById('day-detail').innerHTML = `
      <div class="calendar-detail">
        <div class="calendar-detail-empty">
          ${Icon.get('book')}<p>日付をクリックして<br>詳細を表示</p>
        </div>
      </div>`;
  },

  goToToday() {
    const now = new Date();
    this.year = now.getFullYear();
    this.month = now.getMonth();
    this.selectedDate = fmtDate(now);
    this.render();
  },

  prevMonth() {
    this.month--;
    if (this.month < 0) { this.month = 11; this.year--; }
    this.selectedDate = null;
    this.render();
  },

  nextMonth() {
    this.month++;
    if (this.month > 11) { this.month = 0; this.year++; }
    this.selectedDate = null;
    this.render();
  }
};
