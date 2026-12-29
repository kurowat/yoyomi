const Series = {
  editingId: null,

  openAddModal() {
    this.editingId = null;
    document.getElementById('series-modal-title').textContent = '作品を追加';
    document.getElementById('series-id').value = '';
    document.getElementById('series-form').reset();
    document.getElementById('series-episodes').value = '0';
    document.getElementById('series-last-release').value = '';
    document.getElementById('series-release-interval').value = '0';
    document.getElementById('series-genre').innerHTML = '';
    document.getElementById('series-publishers').innerHTML = '';
    this.populateGenres();
    this.populatePublishers();
    this.resetScheduleForm();
    document.querySelectorAll('#series-status .tag-chip').forEach(b => b.classList.remove('selected'));
    document.querySelector('#series-status .tag-chip[data-status="ongoing"]')?.classList.add('selected');
    this.setupStatusChips();
    this.clearFormErrors();
    this.syncGenreBanner();
    document.getElementById('modal-series').classList.add('open');
  },

  // Show banner when no genres exist; re-populate picker once genres do
  syncGenreBanner() {
    const banner = document.getElementById('series-modal-banner');
    if (!banner) return;
    if (Data.getGenres().length > 0) {
      const sel = Array.from(document.querySelectorAll('#series-genre .tag-chip.selected')).map(b => b.dataset.genreId);
      this.populateGenres(sel);
      banner.style.display = 'none';
    } else {
      banner.style.display = 'block';
    }
  },

  clearFormErrors() {
    document.getElementById('series-form-error').textContent = '';
    document.getElementById('series-form-error').classList.remove('show');
    document.getElementById('series-genre-error').classList.remove('show');
    document.getElementById('series-publisher-error').classList.remove('show');
    document.querySelectorAll('.form-input.error, .form-select.error').forEach(el => el.classList.remove('error'));
  },

  showFormError(msg) {
    const el = document.getElementById('series-form-error');
    el.textContent = msg;
    el.classList.add('show');
  },

  setupStatusChips() {
    const container = document.getElementById('series-status');
    if (!container || container._statusEvents) return;
    container._statusEvents = true;
    container.addEventListener('click', e => {
      const chip = e.target.closest('.tag-chip');
      if (!chip) return;
      container.querySelectorAll('.tag-chip').forEach(c => c.classList.remove('selected'));
      chip.classList.add('selected');
    });
  },

  openEditModal(id) {
    const series = Data.getSeriesById(id);
    if (!series) return;
    this.editingId = id;
    document.getElementById('series-modal-title').textContent = '作品を編集';
    document.getElementById('series-id').value = id;
    document.getElementById('series-title').value = series.title;
    document.getElementById('series-type').value = series.type;
    document.getElementById('series-url').value = series.url || '';
    document.getElementById('series-cover').value = series.cover || '';
    document.getElementById('series-episodes').value = series.episodes_read;
    document.querySelectorAll('#series-status .tag-chip').forEach(b => b.classList.remove('selected'));
    const statusBtn = document.querySelector(`#series-status .tag-chip[data-status="${series.status}"]`);
    if (statusBtn) statusBtn.classList.add('selected');
    this.setupStatusChips();
    this.resetScheduleForm();
    this.setScheduleValues(
      series.schedule_type || '',
      series.schedule_day_of_week,
      series.schedule_week_of_month || 0,
      series.last_release_date || '',
      series.release_interval || 0
    );
    this.populateGenres(series.genre_ids || []);
    this.populatePublishers(series.publishers?.[0]);
    this.clearFormErrors();
    document.getElementById('series-modal-banner').style.display = 'none';
    document.getElementById('modal-series').classList.add('open');
  },

  populateGenres(selectedIds) {
    selectedIds = selectedIds || [];
    const container = document.getElementById('series-genre');
    container.innerHTML = '';
    const genres = Data.getGenres();
    if (genres.length === 0) {
      container.innerHTML = '<span class="badge badge-tag" style="cursor:default">ジャンルがありません</span>';
      return;
    }
    genres.forEach(g => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tag-chip' + (selectedIds.includes(g.id) ? ' selected' : '');
      btn.dataset.genreId = g.id;
      btn.textContent = g.name;
      btn.addEventListener('click', () => {
        btn.classList.toggle('selected');
      });
      container.appendChild(btn);
    });
  },

  populatePublishers(selectedId) {
    const container = document.getElementById('series-publishers');
    container.innerHTML = '';
    const publishers = Data.getPublishers();
    if (publishers.length === 0) {
      container.innerHTML = '<span class="badge badge-tag" style="cursor:default">出版社がありません</span>';
      return;
    }
    publishers.forEach(t => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'publisher-picker-btn' + (t.id === selectedId ? ' selected' : '');
      btn.dataset.publisherId = t.id;
      btn.title = t.name;
      btn.setAttribute('aria-label', t.name);
      btn.innerHTML = publisherIconHtml(t.name, t.icon);
      btn.addEventListener('click', () => {
        container.querySelectorAll('.publisher-picker-btn').forEach(b => b.classList.remove('selected'));
        btn.classList.add('selected');
      });
      container.appendChild(btn);
    });
  },

  async handleSubmit(e) {
    e.preventDefault();
    this.clearFormErrors();

    const id = document.getElementById('series-id').value;
    const title = document.getElementById('series-title').value.trim();
    const type = document.getElementById('series-type').value;
    const url = document.getElementById('series-url').value.trim();
    const cover = document.getElementById('series-cover').value.trim();
    const episodes = parseInt(document.getElementById('series-episodes').value) || 0;
    const genre_ids = Array.from(document.querySelectorAll('#series-genre .tag-chip.selected')).map(b => b.dataset.genreId);
    const tagBtn = document.querySelector('#series-publishers .publisher-picker-btn.selected');
    const tagId = tagBtn ? tagBtn.dataset.publisherId : '';
    const publishers = tagId ? [tagId] : [];
    const schedTypeBtn = document.querySelector('[data-schedtype].selected');
    const schedule_type = schedTypeBtn ? schedTypeBtn.dataset.schedtype : '';
    const needsDay = schedule_type === 'weekly' || schedule_type === 'biweekly' || schedule_type === 'monthly_weekday';
    const dayPickerId = schedule_type === 'monthly_weekday' ? '#sched-monthly-dayofweek' : '#sched-dayofweek';
    const schedule_day_of_week = needsDay
      ? parseInt(document.querySelector(dayPickerId + ' .tag-chip.selected')?.dataset?.day ?? -1)
      : -1;
    const schedule_week_of_month = schedule_type === 'monthly_weekday'
      ? parseInt(document.querySelector('#sched-weekofmonth .tag-chip.selected')?.dataset?.week ?? 0)
      : 0;
    let last_release_date = Data.calcLastReleaseDate(schedule_type, schedule_day_of_week, schedule_week_of_month);
    const manualDate = document.getElementById('sched-biweekly-date').value;
    if (schedule_type === 'biweekly' && manualDate) last_release_date = manualDate;
    const release_interval = Data.getSchedInterval(schedule_type);
    const statusBtn = document.querySelector('#series-status .tag-chip.selected');
    const status = statusBtn ? statusBtn.dataset.status : 'ongoing';

    // Validation
    let hasError = false;
    if (!title) {
      document.getElementById('series-title').classList.add('error');
      hasError = true;
    }
    if (genre_ids.length === 0) {
      document.getElementById('series-genre-error').classList.add('show');
      hasError = true;
    }
    if (episodes < 0) {
      document.getElementById('series-episodes').classList.add('error');
      hasError = true;
    }
    if (hasError) {
      this.showFormError('入力項目を確認してください。');
      return;
    }
    
    if (id) {
      await Data.updateSeries(id, { title, type, url, cover, episodes_read: episodes, genre_ids, publishers, last_release_date, release_interval, schedule_type, schedule_day_of_week, schedule_week_of_month, status });
      toast('保存しました');
    } else {
      await Data.addSeries({ title, type, url, cover, episodes_read: episodes, genre_ids, publishers, last_release_date, release_interval, schedule_type, schedule_day_of_week, schedule_week_of_month, status });
      toast('追加しました');
    }
    document.getElementById('modal-series').classList.remove('open');
    App.refresh();
  },

  // +1 is just +n with n=1
  async handlePlus1(id) { return this.applyPlusN(id, 1); },

  // ── +n popover ────────────────────────────────────
  _plusnId: null,

  setupPlusNPopover() {
    const pop = document.getElementById('plusn-popover');
    const input = document.getElementById('plusn-input');
    document.getElementById('plusn-ok').addEventListener('click', () => this.confirmPlusN());
    document.getElementById('plusn-cancel').addEventListener('click', () => this.closePlusNPopover());
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); this.confirmPlusN(); }
      if (e.key === 'Escape') this.closePlusNPopover();
    });
    document.addEventListener('click', e => {
      if (pop.style.display !== 'block') return;
      if (e.target.closest('.plusn-popover') || e.target.closest('.plusn-trigger')) return;
      this.closePlusNPopover();
    });
    window.addEventListener('resize', () => {
      if (pop.style.display === 'block') this.closePlusNPopover();
    });
  },

  openPlusNPopover(id, btn) {
    const pop = document.getElementById('plusn-popover');
    const input = document.getElementById('plusn-input');
    this._plusnId = id;
    input.value = '1';
    pop.style.display = 'block';
    const r = btn.getBoundingClientRect();
    const pw = pop.offsetWidth, ph = pop.offsetHeight;
    const left = Math.min(Math.max(8, r.left), window.innerWidth - pw - 8);
    let top = r.bottom + 6;
    if (top + ph > window.innerHeight - 8) top = Math.max(8, r.top - ph - 6);
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
    input.focus();
    input.select();
  },

  closePlusNPopover() {
    document.getElementById('plusn-popover').style.display = 'none';
    this._plusnId = null;
  },

  async confirmPlusN() {
    const id = this._plusnId;
    const n = parseInt(document.getElementById('plusn-input').value, 10);
    this.closePlusNPopover();
    if (!id || isNaN(n) || n <= 0) return;
    await this.applyPlusN(id, n);
  },

  // The +n assembly lives in Data.logRead now — this is just the button handler.
  async applyPlusN(id, n) {
    await Data.logRead(id, n);
    toast(`＋${n}話`);
    App.refresh();
  },

  // ponytail: undo-today is just undo-date(today)
  async handleUndo(id) {
    await this.handleUndoDate(id, fmtDate(new Date()));
    toast('今日のチェックを取消しました');
  },

  async handleUndoDate(id, dateStr) {
    // Refresh only when something was actually unticked (untickRead returns false on no-op)
    if (await Data.untickRead(id, dateStr)) App.refresh();
  },

  // Two-step inline confirm: first click arms the button, second deletes
  async handleDelete(id, btn) {
    const series = Data.getSeriesById(id);
    if (!series) return;
    if (btn && !btn._arm) {
      btn._arm = true;
      btn.classList.add('armed');
      btn._orig = btn.innerHTML;
      btn.textContent = '削除?';
      btn._reset = setTimeout(() => {
        btn._arm = false;
        btn.classList.remove('armed');
        btn.innerHTML = btn._orig;
      }, 3000);
      return;
    }
    if (btn) clearTimeout(btn._reset);
    await Data.deleteSeries(id);
    toast('削除しました');
    App.refresh();
  },

  filterByGenre(genreId) {
    Dashboard.addMultiFilter('genre', genreId);
  },

  handleCopyUrl(id) {
    const series = Data.getSeriesById(id);
    if (!series || !series.url) return;
    navigator.clipboard.writeText(series.url).then(() => {
      const btn = document.querySelector(`[data-copy="${id}"]`);
      if (btn) {
        btn.classList.add('copied');
        btn.innerHTML = Icon.get('check');
        setTimeout(() => {
          btn.classList.remove('copied');
          btn.innerHTML = Icon.get('copy');
        }, 1500);
      }
    }).catch(() => {
      const ta = document.createElement('textarea');
      ta.value = series.url;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    });
  },

  handleOpenUrl(id) {
    const series = Data.getSeriesById(id);
    if (!series || !series.url) return;
    if (_hasNative()) {
      _bridge('url.open', { url: series.url }).catch(e => toast('リンクを開けませんでした: ' + e.message));
    } else {
      window.open(series.url, '_blank', 'noopener');
    }
  },

  renderCard(series) {
    const today = fmtDate(new Date());
    const checkedToday = (series.reading_dates || []).includes(today);
    const hasUrl = !!series.url;
    const typeLabel = series.type === 'manga' ? '漫画' : 'ラノベ';
    const statusLabel = series.status === 'ongoing' ? '進行中' : series.status === 'paused' ? '中断' : '終了';

    const genreChips = (series.genre_ids || []).map(id =>
      `<span class="badge badge-genre" style="cursor:pointer" onclick="Series.filterByGenre('${id}')">${Icon.get('bookmark')}${this.esc(Data.genreName(id))}</span>`
    ).join('');

    const tagChips = (series.publishers || []).map(pid => {
      const pub = Data.getPublisher(pid);
      const name = pub ? pub.name : Data.publisherName(pid);
      return `<button type="button" class="series-publisher-icon" title="${this.esc(name)}" aria-label="${this.esc(name)}" onclick="Dashboard.filterByPublisher('${pid}')">${publisherIconHtml(name, pub ? pub.icon : '')}</button>`;
    }).join('');

    // Next-release countdown (the card's most actionable info)
    let nextHtml = '';
    if (series.status !== 'completed') {
      const release = Data.nextReleaseState(series);
      if (release.next) {
        const next = new Date(release.next + 'T00:00:00'); // local midnight, so getDay() is right
        const diff = release.daysUntil;
        const days = ['日','月','火','水','木','金','土'];
        let label, cls;
        if (diff === 0) { label = '本日'; cls = 'today'; }
        else if (diff < 0) { label = '期限切れ'; cls = 'overdue'; }
        else if (diff === 1) { label = '明日'; cls = 'urgent'; }
        else if (diff <= 3) { label = `${diff}日後`; cls = 'urgent'; }
        else { label = `${diff}日後`; cls = ''; }
        nextHtml = `<div class="series-card-next ${cls}">次回: ${label} (${days[next.getDay()]})</div>`;
      }
    }

    // Meta row: status + episodes + pattern
    const schedPattern = Data.formatSchedulePattern(series);
    const pattern = (series.status !== 'completed' && schedPattern && schedPattern !== '不定期') ? ` · ${schedPattern}` : '';

    // Actions: one row — read actions left, utilities right
    let actions = '';
    if (series.status !== 'completed') {
      actions += `<button class="btn btn-sm" onclick="Series.handlePlus1('${series.id}')" title="1話読む">+1</button>`;
      actions += `<button class="btn btn-sm plusn-trigger" onclick="Series.openPlusNPopover('${series.id}', this)" title="n話読む">+n</button>`;
    }
    actions += '<span class="spacer"></span>';
    if (hasUrl) {
      actions += `<button class="btn-url" onclick="Series.handleCopyUrl('${series.id}')" data-copy="${series.id}" title="URLをコピー">${Icon.get('copy')}</button>
        <button class="btn-url" onclick="Series.handleOpenUrl('${series.id}')" title="ブラウザで開く" aria-label="ブラウザで開く">${Icon.get('external')}</button>`;
    }
    actions += `<button class="btn btn-sm btn-ghost" onclick="Series.openEditModal('${series.id}')" title="編集">${Icon.get('pencil')}</button>
      <button class="btn btn-sm btn-danger" onclick="Series.handleDelete('${series.id}', this)" title="削除">${Icon.get('trash')}</button>`;

    const typeAccent = series.type === 'manga' ? 'manga' : 'light_novel';

    // every card gets a fixed book-cover frame: real image or a generated placeholder
    const placeholderHtml = coverPlaceholderHtml(series.title || '');
    window.__coverPh[series.id] = placeholderHtml;
    const coverHtml = series.cover
      ? `<img class="series-card-cover" src="${this.esc(series.cover)}" alt="${this.esc(series.title)}" loading="lazy" decoding="async" onerror="__coverFallback(this,'${series.id}')">`
      : placeholderHtml;

    const undoOverlay = checkedToday
      ? `<button class="series-card-undo" onclick="Series.handleUndo('${series.id}')" title="今日のチェックを取り消す" aria-label="今日のチェックを取り消す">${Icon.get('undo')}</button>`
      : '';

    return `
      <div class="series-card ${checkedToday ? 'checked-today' : ''} ${typeAccent}">
        <div class="series-card-side">
          <div class="series-card-media">${coverHtml}${undoOverlay}</div>
          ${tagChips ? `<div class="series-card-publishers">${tagChips}</div>` : ''}
        </div>
        <div class="series-card-body">
        <div class="series-card-header">
          <span class="series-card-title">${this.esc(series.title)}</span>
          <span class="badge badge-${series.type}">${typeLabel}</span>
        </div>
        ${nextHtml}
        <div class="series-card-badges">
          <span class="badge badge-${series.status}">${statusLabel}</span>
          <span class="series-card-episodes">${series.episodes_read}話読了${pattern}</span>
        </div>
        ${genreChips ? `<div class="series-card-genres">${genreChips}</div>` : ''}
        <div class="series-card-actions">${actions}</div>
        </div>
      </div>
    `;
  },

  resetScheduleForm() {
    document.querySelectorAll('[data-schedtype]').forEach(b => b.classList.remove('selected'));
    document.querySelector('[data-schedtype="weekly"]')?.classList.add('selected');
    this.showSchedOptions('weekly');
    document.querySelectorAll('#sched-dayofweek .tag-chip').forEach(b => b.classList.remove('selected'));
    document.querySelector('#sched-dayofweek .tag-chip')?.classList.add('selected');
    document.querySelectorAll('#sched-monthly-dayofweek .tag-chip').forEach(b => b.classList.remove('selected'));
    document.querySelector('#sched-monthly-dayofweek .tag-chip')?.classList.add('selected');
    document.querySelectorAll('#sched-weekofmonth .tag-chip').forEach(b => b.classList.remove('selected'));
    document.querySelector('#sched-weekofmonth .tag-chip')?.classList.add('selected');
    document.getElementById('series-last-release').value = '';
    document.getElementById('series-release-interval').value = '0';
    document.getElementById('sched-preview').textContent = '';
    this.setupScheduleEvents();
    this.updateSchedulePreview();
  },

  showSchedOptions(type) {
    document.getElementById('sched-weekly-options').style.display = (type === 'weekly' || type === 'biweekly') ? 'block' : 'none';
    document.getElementById('sched-monthly-options').style.display = type === 'monthly_weekday' ? 'block' : 'none';
    const dateInput = document.getElementById('sched-biweekly-date');
    const dateLabel = document.getElementById('sched-biweekly-date-label');
    if (type === 'biweekly') {
      dateInput.style.display = 'block';
      dateLabel.style.display = 'block';
    } else {
      dateInput.style.display = 'none';
      dateLabel.style.display = 'none';
    }
  },

  setScheduleValues(type, dayOfWeek, weekOfMonth, lastDate, interval) {
    if (!type) {
      this.resetScheduleForm();
      return;
    }
    if (type === 'irregular') {
      document.querySelectorAll('[data-schedtype]').forEach(b => b.classList.remove('selected'));
      document.querySelector('[data-schedtype="irregular"]')?.classList.add('selected');
      this.showSchedOptions('irregular');
      document.getElementById('series-last-release').value = '';
      document.getElementById('series-release-interval').value = '0';
      document.getElementById('sched-preview').textContent = '不定期（更新スケジュールなし）';
      return;
    }
    document.querySelectorAll('[data-schedtype]').forEach(b => b.classList.remove('selected'));
    const typeBtn = document.querySelector(`[data-schedtype="${type}"]`);
    if (typeBtn) typeBtn.classList.add('selected');

    this.showSchedOptions(type);
    if (type === 'weekly' || type === 'biweekly') {
      document.querySelectorAll('#sched-dayofweek .tag-chip').forEach(b => b.classList.remove('selected'));
      const dayBtn = document.querySelector(`#sched-dayofweek .tag-chip[data-day="${dayOfWeek}"]`);
      if (dayBtn) dayBtn.classList.add('selected');
    } else if (type === 'monthly_weekday') {
      document.querySelectorAll('#sched-monthly-dayofweek .tag-chip').forEach(b => b.classList.remove('selected'));
      const dayBtn = document.querySelector(`#sched-monthly-dayofweek .tag-chip[data-day="${dayOfWeek}"]`);
      if (dayBtn) dayBtn.classList.add('selected');
      document.querySelectorAll('#sched-weekofmonth .tag-chip').forEach(b => b.classList.remove('selected'));
      const weekBtn = document.querySelector(`#sched-weekofmonth .tag-chip[data-week="${weekOfMonth}"]`);
      if (weekBtn) weekBtn.classList.add('selected');
    }
    document.getElementById('series-last-release').value = lastDate || '';
    document.getElementById('series-release-interval').value = String(interval || 0);
    this.setupScheduleEvents();
    this.updateSchedulePreview();
  },

  updateSchedulePreview() {
    const schedBtn = document.querySelector('[data-schedtype].selected');
    const type = schedBtn ? schedBtn.dataset.schedtype : '';
    const needsDay = type === 'weekly' || type === 'biweekly' || type === 'monthly_weekday';
    const dayPicker = needsDay ? document.querySelector((type === 'monthly_weekday' ? '#sched-monthly-dayofweek' : '#sched-dayofweek') + ' .tag-chip.selected') : null;
    const dayOfWeek = dayPicker ? parseInt(dayPicker.dataset.day) : -1;
    const weekOfMonth = type === 'monthly_weekday'
      ? parseInt(document.querySelector('#sched-weekofmonth .tag-chip.selected')?.dataset?.week ?? 0)
      : 0;
    let lastDate = Data.calcLastReleaseDate(type, dayOfWeek, weekOfMonth);
    const manualDate = document.getElementById('sched-biweekly-date').value;
    if (type === 'biweekly' && manualDate) lastDate = manualDate;
    const interval = Data.getSchedInterval(type);
    document.getElementById('series-last-release').value = lastDate;
    document.getElementById('series-release-interval').value = String(interval);
    if (type === 'biweekly' && lastDate) {
      document.getElementById('sched-biweekly-date').value = lastDate;
    }
    const el = document.getElementById('sched-preview');
    if (type === 'irregular') {
      el.textContent = '不定期（更新スケジュールなし）';
      document.getElementById('sched-weekly-options').style.display = 'none';
      document.getElementById('sched-monthly-options').style.display = 'none';
      return;
    }
    if (type) {
      const days = ['月', '火', '水', '木', '金', '土', '日'];
      const weeks = ['第1', '第2', '第3', '第4'];
      const labels = { daily: '毎日', weekly: '毎週', biweekly: '隔週', 'monthly_weekday': '' };
      const label = type === 'monthly_weekday'
        ? `${weeks[weekOfMonth - 1] || ''}${days[dayOfWeek] || ''}曜日`
        : labels[type] + (needsDay ? days[dayOfWeek] + '曜日' : '');
      el.textContent = `${label} → 前回: ${lastDate || '?'}（${interval}日間隔）`;
    } else {
      el.textContent = '';
    }
  },

  setupScheduleEvents() {
    const self = this;
    const schedTypeContainer = document.querySelector('[data-schedtype]')?.parentElement;
    if (schedTypeContainer && !schedTypeContainer._schedEvents) {
      schedTypeContainer._schedEvents = true;
      schedTypeContainer.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-schedtype]');
        if (!btn) return;
        schedTypeContainer.querySelectorAll('[data-schedtype]').forEach(x => x.classList.remove('selected'));
        btn.classList.add('selected');
        self.showSchedOptions(btn.dataset.schedtype);
        self.updateSchedulePreview();
      });
    }
    ['sched-dayofweek', 'sched-monthly-dayofweek', 'sched-weekofmonth'].forEach(id => {
      const container = document.getElementById(id);
      if (!container || container._schedEvents) return;
      container._schedEvents = true;
      container.addEventListener('click', (e) => {
        const btn = e.target.closest('.tag-chip');
        if (!btn) return;
        container.querySelectorAll('.tag-chip').forEach(x => x.classList.remove('selected'));
        btn.classList.add('selected');
        self.updateSchedulePreview();
      });
    });
  },

  esc(s) {
    if (!s) return '';
    const d = document.createElement('div');
    d.textContent = s;
    return d.innerHTML;
  }
};
