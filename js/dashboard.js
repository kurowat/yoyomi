const Dashboard = {
  sortBy: 'title',
  sortOrder: 1,
  _lastGenreCount: 0,
  _lastPublisherCount: 0,

  // Multi-select state: sets of selected IDs per category
  _selectedGenres: new Set(),
  _selectedPublishers: new Set(),
  // Single-select state (type, status) — source of truth.
  // Status defaults to 進行中: the shelf shows what you're reading.
  _singleFilters: { type: '', status: 'ongoing' },

  render() {
    // Type chips are static in index.html; genre/tag chips are rebuilt below when their count changes
    if (Data.getGenres().length !== this._lastGenreCount) {
      this.populateGenreFilter();
      this._lastGenreCount = Data.getGenres().length;
    }
    if (Data.getPublishers().length !== this._lastPublisherCount) {
      this.populatePublisherFilter();
      this._lastPublisherCount = Data.getPublishers().length;
    }
    this.setupFilterChips();
    this.renderStats();
    this.renderWorkList();
  },

  populateGenreFilter() {
    const c = document.querySelector('.filter-chips[data-filter="genre"]');
    if (!c) return;
    c.innerHTML = '';
    Data.getGenres().forEach(g => {
      const el = document.createElement('span');
      // Re-apply selection: repopulation must not desync chips from _selectedGenres
      el.className = 'tag-chip' + (this._selectedGenres.has(g.id) ? ' selected' : '');
      el.dataset.value = g.id;
      el.textContent = g.name;
      c.appendChild(el);
    });
  },

  populatePublisherFilter() {
    const c = document.querySelector('.filter-chips[data-filter="publisher"]');
    if (!c) return;
    c.innerHTML = '';
    Data.getPublishers().forEach(t => {
      const el = document.createElement('span');
      // Re-apply selection: repopulation must not desync chips from _selectedPublishers
      el.className = 'tag-chip publisher-filter-btn' + (this._selectedPublishers.has(t.id) ? ' selected' : '');
      el.dataset.value = t.id;
      el.title = t.name;
      el.innerHTML = publisherIconHtml(t.name, t.icon);
      c.appendChild(el);
    });
  },

  setupFilterChips() {
    document.querySelectorAll('.filter-chips').forEach(container => {
      if (container._chipEvents) return;
      container._chipEvents = true;
      container.addEventListener('click', e => {
        const chip = e.target.closest('.tag-chip');
        if (!chip || !container.contains(chip)) return;
        const filter = container.dataset.filter;

        if (filter === 'genre') {
          this.toggleMultiFilter('genre', chip.dataset.value, chip);
        } else if (filter === 'publisher') {
          this.toggleMultiFilter('publisher', chip.dataset.value, chip);
        } else if (filter === 'type') {
          // Single-select toggle: click again to clear (nothing selected = all)
          const next = this._singleFilters[filter] === chip.dataset.value ? '' : chip.dataset.value;
          container.querySelectorAll('.tag-chip').forEach(c => c.classList.toggle('selected', c.dataset.value === next));
          this._singleFilters[filter] = next;
          this.renderWorkList();
        }
      });
    });

    // Status chips (top row) — toggle the status filter
    document.querySelectorAll('#status-chips .status-chip').forEach(btn => {
      if (btn._bound) return;
      btn._bound = true;
      btn.addEventListener('click', () => {
        const s = btn.dataset.status;
        this._singleFilters.status = (this._singleFilters.status === s) ? '' : s;
        this.renderWorkList();
      });
    });
  },

  toggleMultiFilter(category, value, chip) {
    const set = category === 'genre' ? this._selectedGenres : this._selectedPublishers;
    if (set.has(value)) { set.delete(value); chip.classList.remove('selected'); }
    else { set.add(value); chip.classList.add('selected'); }
    this.renderWorkList();
  },

  // Shared by card badges: add a genre/tag to the multi-select and sync its chip
  addMultiFilter(category, id) {
    const set = category === 'genre' ? this._selectedGenres : this._selectedPublishers;
    if (!set.has(id)) {
      set.add(id);
      const chip = document.querySelector(`.filter-chips[data-filter="${category}"] .tag-chip[data-value="${id}"]`);
      if (chip) chip.classList.add('selected');
    }
    this.renderWorkList();
  },

  renderStats() {
    const series = Data.getSeries();
    const today = fmtDate(new Date());
    document.getElementById('stat-today').textContent = Data.getSeriesReadToday().length;
    document.getElementById('stat-ongoing').textContent = series.filter(w => w.status === 'ongoing').length;
    document.getElementById('stat-paused').textContent = series.filter(w => w.status === 'paused').length;
    document.getElementById('stat-completed').textContent = series.filter(w => w.status === 'completed').length;

    // Today strip: moon numeral + date label
    const d = new Date();
    const days = ['日','月','火','水','木','金','土'];
    document.getElementById('moon-day').textContent = d.getDate();
    document.getElementById('today-date').textContent = `${d.getMonth()+1}月 (${days[d.getDay()]})`;
    // 本日更新: releases due today (inclusive) — same geometry as calendar dots
    const releasing = series.filter(w => w.status !== 'completed' && Data.isReleaseDay(w, today)).length;
    document.getElementById('stat-releasing').textContent = releasing;

    this.renderCountdown(series);

    // Highlight active status chip
    const activeStatus = this._singleFilters.status;
    document.querySelectorAll('#status-chips .status-chip').forEach(b =>
      b.classList.toggle('active', b.dataset.status === activeStatus)
    );
  },

  // Live countdown to the nearest release — the hero takeaway
  renderCountdown(series) {
    const el = document.getElementById('today-countdown');
    if (!el) return;
    const todo = series.filter(w =>
      w.status !== 'completed' &&
      (w.schedule_type && w.schedule_type !== 'irregular')
    );
    // Next release for the countdown: the derived answer, one rounding, no drift
    const dated = todo.map(w => {
      const release = Data.nextReleaseState(w);
      if (!release.next) return null;
      return { w, diff: release.daysUntil };
    }).filter(Boolean);

    if (dated.length === 0) {
      el.textContent = '';
      return;
    }

    dated.sort((a, b) => a.diff - b.diff);
    const min = dated[0].diff;
    const ones = dated.filter(x => x.diff === min).map(x => x.w.title);

    let dayWord;
    if (min > 0) dayWord = `あと <b>${min}日</b>`;
    else if (min === 0) dayWord = '<b>今日</b>';
    else dayWord = `<b>${-min}日前</b>`;

    const names = ones.slice(0, 2).map(n => Series.esc(n)).join('、');
    const plus = ones.length > 2 ? ` ほか${ones.length - 2}作品` : '';
    el.innerHTML = `次回更新まで ${dayWord}　·　${names}${plus}`;
  },

  // ── Query syntax parser ──────────────────────────────
  // Lives in Data.parseQuery now — the whole filter pipeline is pure (Data.matchSeries).

  // ── Active filter pills ─────────────────────────────
  renderActiveFilters() {
    const row = document.getElementById('active-filters-row');
    const container = document.getElementById('active-filters');
    if (!row || !container) return;

    const pills = [];

    // From query filters
    const query = (document.getElementById('search-input').value || '').toLowerCase().trim();
    const parsed = Data.parseQuery(query);
    if (parsed.type) {
      const labels = { manga: '漫画', light_novel: 'ラノベ' };
      pills.push({ label: `タイプ: ${labels[parsed.type] || parsed.type}`, clear: () => this.clearQueryFilter('type', parsed.type) });
    }
    if (parsed.status) {
      const labels = { ongoing: '進行中', paused: '中断', completed: '終了' };
      pills.push({ label: `状態: ${labels[parsed.status] || parsed.status}`, clear: () => this.clearQueryFilter('status', parsed.status) });
    }
    if (parsed.genres) {
      parsed.genres.forEach(id => {
        const name = Data.genreName(id);
        pills.push({ label: `ジャンル: ${name}`, clear: () => this.clearQueryFilter('genre', id) });
      });
    }

    // From multi-select genre filters
    this._selectedGenres.forEach(id => {
      const name = Data.genreName(id);
      pills.push({ label: `ジャンル: ${name}`, clear: () => this.removeGenreFilter(id) });
    });

    // From multi-select tag filters
    this._selectedPublishers.forEach(id => {
      const name = Data.publisherName(id);
      pills.push({ label: `出版社: ${name}`, clear: () => this.removePublisherFilter(id) });
    });

    // From single-select chips (type/status)
    if (this._singleFilters.type) {
      const labels = { manga: '漫画', light_novel: 'ラノベ' };
      pills.push({ label: `タイプ: ${labels[this._singleFilters.type]}`, clear: () => this.clearSingleFilter('type') });
    }
    if (this._singleFilters.status) {
      const labels = { ongoing: '進行中', paused: '中断', completed: '終了' };
      pills.push({ label: `状態: ${labels[this._singleFilters.status]}`, clear: () => this.clearSingleFilter('status') });
    }

    if (pills.length === 0) {
      row.style.display = 'none';
      container.innerHTML = '';
      return;
    }

    row.style.display = 'flex';

    container.innerHTML = pills.map((p, i) =>
      `<span class="active-filter-pill">${Series.esc(p.label)}<button class="remove-filter" data-idx="${i}" title="削除">${Icon.get('x')}</button></span>`
    ).join('');

    // Bind remove handlers
    container.querySelectorAll('.remove-filter').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.idx);
        pills[idx].clear();
      });
    });
  },

  // Resolve a raw query token value to its canonical key (genre id, or mapped status/type)
  _resolveTokenValue(key, raw) {
    const v = raw.toLowerCase();
    if (key === 'genre') {
      const g = Data.getGenres().find(g => g.name.toLowerCase() === v);
      return g ? g.id : v;
    }
    return Data.valueMap[v] || v;
  },

  clearQueryFilter(key, value) {
    // Remove the key:value token(s) that resolve to `value`, keep the rest
    const input = document.getElementById('search-input');
    if (!input) return;
    input.value = input.value.split(/\s+/).filter(t => {
      const m = t.match(/^(\w+):(.+)$/i);
      if (!m || m[1].toLowerCase() !== key) return true;
      return this._resolveTokenValue(key, m[2]) !== value;
    }).join(' ');
    this.updateSearchClear();
    this.renderWorkList();
  },

  clearSingleFilter(key) {
    this._singleFilters[key] = '';
    // type: clear the rail chip highlight. status: has no rail chips —
    // the #status-chips highlight is re-synced by renderStats() in renderWorkList()
    document.querySelectorAll(`.filter-chips[data-filter="${key}"] .tag-chip`).forEach(x => x.classList.remove('selected'));
    this.renderWorkList();
  },

  removeGenreFilter(id) {
    this._selectedGenres.delete(id);
    const chip = document.querySelector(`.filter-chips[data-filter="genre"] .tag-chip[data-value="${id}"]`);
    if (chip) chip.classList.remove('selected');
    this.renderWorkList();
  },

  removePublisherFilter(id) {
    this._selectedPublishers.delete(id);
    const chip = document.querySelector(`.filter-chips[data-filter="publisher"] .tag-chip[data-value="${id}"]`);
    if (chip) chip.classList.remove('selected');
    this.renderWorkList();
  },

  // ── Clear all ───────────────────────────────────────
  clearAllFilters() {
    // Restore the fresh-load shelf: no type/genre/tag filters, status back to 進行中
    this._singleFilters = { type: '', status: 'ongoing' };
    this._selectedGenres.clear();
    this._selectedPublishers.clear();
    document.querySelectorAll('.filter-chips .tag-chip').forEach(c => c.classList.remove('selected'));
    this.clearSearch();
  },

  clearSearch() {
    const input = document.getElementById('search-input');
    if (input) {
      input.value = '';
      this.updateSearchClear();
    }
    this.renderWorkList();
  },

  updateSearchClear() {
    const input = document.getElementById('search-input');
    const clearBtn = document.getElementById('search-clear');
    if (input && clearBtn) {
      clearBtn.style.display = input.value ? '' : 'none';
    }
  },

  // ── Filtering & Rendering ───────────────────────────
  renderWorkList() {
    const scrollY = window.scrollY;
    const checkedContainer = document.getElementById('series-list-checked');
    const container = document.getElementById('series-list');
    const todaySection = document.getElementById('today-section');
    const todayCountEl = document.getElementById('today-count');
    const series = Data.getSeries();
    const today = fmtDate(new Date());

    const checkedSeries = series.filter(w => (w.reading_dates || []).includes(today));
    const uncheckedSeries = series.filter(w => !(w.reading_dates || []).includes(today));

    // Update today count
    if (todayCountEl) {
      todayCountEl.textContent = checkedSeries.length + '件';
    }

    // Show/hide today section
    if (todaySection) {
      if (checkedSeries.length > 0) {
        todaySection.style.display = 'block';
        checkedContainer.innerHTML = checkedSeries.map(w => Series.renderCard(w)).join('');
      } else {
        todaySection.style.display = 'none';
        checkedContainer.innerHTML = '';
      }
    }

    if (uncheckedSeries.length === 0 && checkedSeries.length === 0) {
      container.innerHTML = '<div class="empty-state" style="grid-column:1/-1"><p>作品がありません。「＋作品を追加」から作品を追加してください。</p></div>';
      this.updateSearchCount(0, series.length);
      this.renderActiveFilters();
      return;
    }

    // Gather filter values
    const queryText = (document.getElementById('search-input').value || '').toLowerCase().trim();
    const clearBtn = document.getElementById('search-clear');
    if (clearBtn) clearBtn.style.display = queryText ? '' : 'none';

    // The pure filter pipeline (query tokens + chips + AND sets + sort) lives in Data.
    const filtered = Data.matchSeries(uncheckedSeries, {
      queryText,
      type: this._singleFilters.type,
      status: this._singleFilters.status,
      genres: this._selectedGenres,
      publishers: this._selectedPublishers,
      sortBy: this.sortBy,
      sortOrder: this.sortOrder
    });

    // Update result count
    this.updateSearchCount(filtered.length, series.length);

    // Render active filter pills
    this.renderActiveFilters();

    // Render cards
    if (filtered.length === 0 && checkedSeries.length === 0) {
      container.innerHTML = '<div class="empty-state" style="grid-column:1/-1"><p>作品がありません。「＋作品を追加」から作品を追加してください。</p></div>';
    } else if (filtered.length === 0) {
      container.innerHTML = '<div class="empty-state" style="grid-column:1/-1"><p>フィルターに該当する作品はありません。</p></div>';
    } else {
      container.innerHTML = filtered.map(w => Series.renderCard(w)).join('');
    }

    this.renderStats();
    window.scrollTo(0, scrollY);
  },

  updateSearchCount(matched, total) {
    const countEl = document.getElementById('search-count');
    if (countEl) {
      if (matched === total && total > 0) {
        countEl.textContent = '';
      } else if (total > 0) {
        countEl.textContent = `${matched}/${total}`;
      } else {
        countEl.textContent = '';
      }
    }
  },

  filterByPublisher(tagId) {
    this.addMultiFilter('publisher', tagId);
  },

  handleSearch() {
    this.updateSearchClear();
    this.renderWorkList();
  }
};
