// Minimal toast — one element, reused for all confirmations
function toast(msg) {
  let el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('show'), 2000);
}

const App = {
  currentPage: 'dashboard',

  async init() {
    const ok = await Store.init();
    if (!ok) { this.showServerDown(); return; }

    if (Data.getGenres().length === 0) {
      for (const n of ['アクション','ファンタジー','恋愛・ラブコメ','グルメ','異世界','エロ','コメディ','日常','学園','青春','冒険','ミステリー','癒し','宮廷・令嬢','ドラマ']) {
        await Data.addGenre(n);
      }
    }

    this.setupModalClose();
    this.setupForms();
    this.setupShortcuts();
    Series.setupPlusNPopover();
    this.navigate();
    startServerCheck();
    window.addEventListener('hashchange', () => this.navigate());
  },

  // Runs after any modal closes: refresh the series modal's genre picker
  // (e.g. user created a genre from the no-genres banner)
  afterModalClose() {
    if (document.getElementById('modal-series')?.classList.contains('open')) {
      Series.syncGenreBanner();
    }
    if (this.currentPage === 'dashboard') Dashboard.render();
  },

  setupModalClose() {
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        document.querySelectorAll('.modal-overlay.open').forEach(el => el.classList.remove('open'));
        this.afterModalClose();
      }
    });
    document.querySelectorAll('.modal-overlay').forEach(overlay => {
      overlay.addEventListener('click', e => {
        if (e.target === overlay) {
          overlay.classList.remove('open');
          this.afterModalClose();
        }
      });
    });
    document.querySelectorAll('.modal-close').forEach(btn => {
      btn.addEventListener('click', () => {
        btn.closest('.modal-overlay').classList.remove('open');
        this.afterModalClose();
      });
    });
  },

  // Keyless commands for a keyboard-heavy daily tool: n=new, s=search,
  // arrow keys move focus between filter chips within the same group.
  setupShortcuts() {
    document.addEventListener('keydown', e => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.isComposing) return;
      if (document.querySelector('.modal-overlay.open')) return;
      const t = e.target;
      if (t && (t.nodeName === 'INPUT' || t.nodeName === 'TEXTAREA' || t.nodeName === 'SELECT' || t.isContentEditable)) return;
      if (this.currentPage !== 'dashboard') return;

      // Arrow keys: move focus between chips in the same filter group
      if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') &&
          t && (t.classList.contains('tag-chip') || t.classList.contains('status-chip'))) {
        const chips = Array.from(t.parentElement.querySelectorAll('.tag-chip, .status-chip'));
        const i = chips.indexOf(t);
        if (i !== -1 && chips.length > 1) {
          e.preventDefault();
          const n = e.key === 'ArrowRight' ? (i + 1) % chips.length : (i - 1 + chips.length) % chips.length;
          chips[n].focus();
        }
        return;
      }

      if (e.key === 'n' || e.key === 'N') { e.preventDefault(); Series.openAddModal(); }
      else if (e.key === 's' || e.key === 'S') {
        e.preventDefault();
        const input = document.getElementById('search-input');
        input?.focus();
        input?.select();
      }
    });
  },

  setupForms() {
    document.getElementById('series-form')?.addEventListener('submit', e => Series.handleSubmit(e));
    document.getElementById('taxonomy-form')?.addEventListener('submit', e => Taxonomy.handleSubmit(e));

    const searchInput = document.getElementById('search-input');
    if (searchInput) {
      let timer;
      searchInput.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(() => Dashboard.handleSearch(), 200);
      });
      // Handle Enter key to trigger search immediately
      searchInput.addEventListener('keydown', e => {
        if (e.key === 'Enter') {
          clearTimeout(timer);
          Dashboard.handleSearch();
        }
      });
    }

  },

  navigate() {
    const page = (location.hash || '#dashboard').replace('#', '') || 'dashboard';
    document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
    document.querySelectorAll('.nav-link').forEach(l => l.classList.remove('active'));
    const pageEl = document.getElementById(`page-${page}`);
    if (pageEl) {
      pageEl.classList.add('active');
      document.querySelector(`.nav-link[href="#${page}"]`)?.classList.add('active');
      this.currentPage = page;
      if (page === 'dashboard') Dashboard.render();
      else if (page === 'calendar') Calendar.init();
      else if (page === 'schedule') Schedule.render();
    } else {
      location.hash = 'dashboard';
    }
  },

  // Re-render the current page from the cache. Every mutation already refreshed
  // its own slice via Data._write, so there is nothing left to fetch here.
  async refresh() {
    if (this.currentPage === 'dashboard') Dashboard.renderWorkList();
    else if (this.currentPage === 'calendar') Calendar.render();
    else if (this.currentPage === 'schedule') Schedule.render();
  },

  showServerDown() {
    document.body.innerHTML = `
      <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;background:var(--night);color:var(--ink);text-align:center;padding:2rem">
        <div style="margin-bottom:1rem;color:var(--lamp);display:flex;justify-content:center">${Icon.get('zap', 'icon-xl')}</div>
        <h1 style="font-size:1.5rem;margin-bottom:0.5rem">サーバーが起動していません</h1>
        <p style="color:var(--ink-2);margin-bottom:2rem">サーバーを起動してからページを再読み込みしてください。</p>
        <div style="display:flex;gap:1rem">
          <button onclick="location.reload()" style="padding:0.6rem 1.5rem;background:var(--lamp);color:var(--ink);border:none;border-radius:12px;cursor:pointer;font-size:1rem">再読み込み</button>
          <button onclick="App.showServerDown()" style="padding:0.6rem 1.5rem;background:var(--night-2);color:var(--ink);border:1px solid var(--line);border-radius:12px;cursor:pointer;font-size:1rem">再試行</button>
        </div>
      </div>`;
    document.title = 'サーバー未起動';
  }
};
