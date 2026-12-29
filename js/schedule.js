const Schedule = {
  filterDay: -1,
  _synced: false,

  async render() {
    if (!this._synced) {
      await Data.syncScheduleDates();
      this._synced = true;
    }
    const container = document.getElementById('schedule-list');
    const all = Data.getSeries().filter(s => s.status !== 'completed' && ((s.schedule_type && s.schedule_type !== 'irregular') || (s.last_release_date && s.release_interval)));
    this.renderSummary(all);
    this.markTodayFilter();

    let series = all;
    if (this.filterDay >= 0) {
      series = series.filter(s => s.schedule_type === 'daily' || s.schedule_day_of_week === this.filterDay);
    }

    if (series.length === 0) {
      const msg = this.filterDay >= 0 ? '該当する作品はありません。' : '更新スケジュールが設定されている進行中の作品はありません。';
      container.innerHTML = '<div class="empty-state"><p>' + msg + '</p></div>';
      return;
    }

    const todayStr = fmtDate(new Date());
    const enriched = series.map(s => {
      const release = Data.nextReleaseState(s);
      const intervalLabel = Data.formatSchedulePattern(s) || s.release_interval + '日';
      const dueToday = Data.isReleaseDay(s, todayStr);
      const daysLeft = release.next ? release.daysUntil : null;
      return { s, nextDate: dueToday ? todayStr : release.next, intervalLabel, daysLeft, dueToday };
    });

    enriched.sort((a, b) => {
      if (!a.nextDate) return 1;
      if (!b.nextDate) return -1;
      return a.nextDate.localeCompare(b.nextDate);
    });

    const groups = [
      ['期限切れ', enriched.filter(e => e.daysLeft !== null && e.daysLeft < 0)],
      ['本日', enriched.filter(e => e.dueToday)],
      ['明日', enriched.filter(e => !e.dueToday && e.daysLeft === 1)],
      ['今週', enriched.filter(e => !e.dueToday && e.daysLeft !== null && e.daysLeft >= 2 && e.daysLeft <= 3)],
      ['それ以降', enriched.filter(e => !e.dueToday && (e.daysLeft === null || e.daysLeft >= 4))]
    ];

    container.innerHTML = groups.filter(([, items]) => items.length).map(([label, items]) => `
      <div class="schedule-group">
        <div class="schedule-group-title">${label}<span class="schedule-group-count">${items.length}件</span></div>
        <div class="schedule-cards">${items.map(e => this.rowHtml(e)).join('')}</div>
      </div>`).join('');
  },

  renderSummary(all) {
    const el = document.getElementById('schedule-summary');
    if (!el) return;
    const todayStr = fmtDate(new Date());
    const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
    const tomorrowStr = fmtDate(tomorrow);
    const today = all.filter(s => Data.isReleaseDay(s, todayStr)).length;
    const tomorrowN = all.filter(s => !Data.isReleaseDay(s, todayStr) && (Data.nextReleaseState(s).daysUntil === 1 || Data.isReleaseDay(s, tomorrowStr))).length;
    const within7 = all.filter(s => { const d = Data.nextReleaseState(s).daysUntil; return Data.isReleaseDay(s, todayStr) || (d !== null && d <= 7); }).length;
    const stat = (v, label) =>
      `<div class="schedule-summary-stat"><span class="schedule-summary-stat-value">${v}</span><span class="schedule-summary-stat-label">${label}</span></div>`;
    el.innerHTML = `${stat(today, '本日更新')}${stat(tomorrowN, '明日')}${stat(within7, '7日以内')}`;
  },

  markTodayFilter() {
    const dow = (new Date().getDay() + 6) % 7;
    document.querySelectorAll('.schedule-day-filter').forEach(b =>
      b.classList.toggle('is-today', Number(b.dataset.day) === dow));
  },

  rowHtml(e) {
    const s = e.s;
    let daysLeftHtml = '<span style="color:var(--ink-3)">-</span>';
    if (e.dueToday) daysLeftHtml = '<span class="days-left-badge badge-urgent">本日</span>';
    else if (e.daysLeft !== null) {
      if (e.daysLeft < 0) daysLeftHtml = '<span class="days-left-badge badge-overdue">期限切れ</span>';
      else if (e.daysLeft === 1) daysLeftHtml = '<span class="days-left-badge badge-urgent">明日</span>';
      else if (e.daysLeft <= 3) daysLeftHtml = `<span class="days-left-badge badge-urgent">${e.daysLeft}日</span>`;
      else daysLeftHtml = `<span class="days-left-badge" style="color:var(--ink-2)">${e.daysLeft}日後</span>`;
    }

    const humanDate = e.nextDate
      ? (() => { const d = new Date(e.nextDate + 'T00:00:00'); const wd = ['月', '火', '水', '木', '金', '土', '日'][(d.getDay() + 6) % 7]; return `${d.getMonth() + 1}月${d.getDate()}日（${wd}）`; })()
      : '-';

    const urlHtml = s.url
      ? `<button class="btn-url" onclick="Series.handleCopyUrl('${s.id}')" data-copy="${s.id}" title="URLをコピー" aria-label="URLをコピー">${Icon.get('copy')}</button><button class="btn-url" onclick="Series.handleOpenUrl('${s.id}')" title="新しいタブで開く" aria-label="新しいタブで開く">${Icon.get('external')}</button>`
      : '';

    const typeLabel = s.type === 'manga' ? '漫画' : 'ラノベ';
    window.__coverPh[s.id] = coverPlaceholderHtml(s.title || '');
    const cover = s.cover
      ? `<img class="schedule-card-cover-img" src="${Series.esc(s.cover)}" alt="" loading="lazy" decoding="async" onerror="__coverFallback(this,'${s.id}')">`
      : window.__coverPh[s.id];
    const urgentCls = e.dueToday || (e.daysLeft !== null && e.daysLeft >= 1 && e.daysLeft <= 3) ? ' urgent' : (e.daysLeft !== null && e.daysLeft < 0 ? ' overdue' : '');

    return `
      <div class="schedule-card${urgentCls} ${s.type}">
        <div class="schedule-card-cover">${cover}</div>
        <div class="schedule-card-main">
          <div class="schedule-card-header">
            <span class="schedule-card-title">${Series.esc(s.title)}</span>
            <span class="badge badge-${s.type}">${typeLabel}</span>
          </div>
          <div class="schedule-card-pattern">${Series.esc(e.intervalLabel)}</div>
        </div>
        <div class="schedule-card-next">
          <span class="schedule-next-date">${humanDate}</span>
          ${daysLeftHtml}
        </div>
        <div class="schedule-card-actions">
          <button class="btn btn-sm btn-primary" onclick="Series.handlePlus1('${s.id}')" title="今日読んだことにする">読む</button>
          ${urlHtml}
          <button class="btn-url" onclick="Series.openEditModal('${s.id}')" title="編集" aria-label="編集">${Icon.get('pencil')}</button>
          <button class="btn btn-sm btn-danger" onclick="Series.handleDelete('${s.id}', this)">削除</button>
        </div>
      </div>`;
  },

  filterByDay(day) {
    this.filterDay = this.filterDay === day ? -1 : day;
    document.querySelectorAll('.schedule-day-filter').forEach(b => b.classList.remove('selected'));
    if (this.filterDay >= 0) {
      const btn = document.querySelector(`.schedule-day-filter[data-day="${this.filterDay}"]`);
      if (btn) btn.classList.add('selected');
    } else {
      document.querySelector('.schedule-day-filter[data-day="-1"]')?.classList.add('selected');
    }
    this.render();
  }
};
