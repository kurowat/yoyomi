// ── Icons ─────────────────────────────────────────────────
// Inline SVG line icons (stroke=currentColor). Replaces emoji/text glyphs,
// which render blank/tofu on systems without an emoji font.
const ICON_PATHS = {
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  pencil: '<path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M10 11v6M14 11v6"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5 5.5 5.5 0 0 1-5.5 5.5H11"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  book: '<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>',
  zap: '<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/>',
  bookmark: '<path d="M19 21l-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>',
  tag: '<path d="M12.59 2.59a2 2 0 0 1 2.82 0l7.18 7.18a2 2 0 0 1 0 2.83l-7.18 7.18a2 2 0 0 1-2.83 0l-7.18-7.18a2 2 0 0 1 0-2.83Z"/><circle cx="7.5" cy="7.5" r="1" fill="currentColor"/>',
  'chevron-left': '<path d="m15 18-6-6 6-6"/>',
  'chevron-right': '<path d="m9 18 6-6-6-6"/>'
};
const Icon = {
  get(name, cls) {
    return `<svg class="icon-svg${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICON_PATHS[name] || ''}</svg>`;
  }
};

// Publisher logo per tag name (downloaded by scripts/fetch-tag-icons.py).
// Unknown/custom tags fall back to the generic tag SVG.
const PUBLISHER_ICONS = {
  "HERO's Web": 'assets/publishers/heros-web.png',
  'pixivコミック': 'assets/publishers/pixiv.png',
  'ReadRealm': 'assets/publishers/readrealm.png',
  'なろう': 'assets/publishers/narou.png',
  'アルファポリス': 'assets/publishers/alphapolis.png',
  'カクヨム': 'assets/publishers/kakuyomu.png',
  'カドコミ': 'assets/publishers/kadocomi.png',
  'コミックDAYS': 'assets/publishers/comic-days.png',
  'コミックガルド': 'assets/publishers/comic-gardo.png',
  'コミックトレイル': 'assets/publishers/comic-trail.png',
  'コロナEX': 'assets/publishers/corona-ex.png',
  'サンデーうぇぶり': 'assets/publishers/sunday-webry.png',
  'チャンピオンクロス': 'assets/publishers/champion-cross.png',
  'マガポケ': 'assets/publishers/magapoke.png',
  'ヤンジャン＋': 'assets/publishers/yanjan-plus.png',
  'ヤンチャンWEB': 'assets/publishers/yanchan-web.png',
  'ヤンマガWEB': 'assets/publishers/yanmaga-web.png',
  '漫画UP!': 'assets/publishers/manga-up.png',
  '竹コミ': 'assets/publishers/takecomic.png',
};
const _escHtml = str => String(str).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PUBLISHER_COLORS = ['#B65C3D', '#7E4F92', '#5F7D4F', '#48698F', '#C47B3A', '#4F7D6B'];
function publisherMonogramHtml(name) {
  let h = 0;
  for (const ch of String(name)) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  const label = [...String(name).trim()].slice(0, 2).join('') || '?';
  return `<span class="publisher-monogram" style="background:${PUBLISHER_COLORS[h % PUBLISHER_COLORS.length]}" title="${_escHtml(name)}">${_escHtml(label)}</span>`;
}
function publisherIconHtml(name, icon) {
  const file = icon || PUBLISHER_ICONS[name];
  if (file) return `<img class="series-publisher-logo" src="assets/publishers/${_escHtml(file)}" alt="" loading="lazy" decoding="async" data-publisher-name="${_escHtml(name)}" onerror="this.outerHTML=publisherMonogramHtml(this.dataset.publisherName)">`;
  return publisherMonogramHtml(name);
}
window.__coverPh = {};
window.__coverFallback = (el, id) => { const h = window.__coverPh[id]; if (h) el.outerHTML = h; };
function coverPlaceholderHtml(title) {
  let h = 0;
  for (const ch of String(title)) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  const hues = [18, 35, 150, 210, 265, 330];
  const first = [...String(title).trim()][0] || '書';
  return `<div class="series-card-placeholder" style="--ph:${hues[h % hues.length]}"><span class="series-card-placeholder-char">${_escHtml(first)}</span><span class="series-card-placeholder-title">${_escHtml(title)}</span></div>`;
}

// ── API Client ────────────────────────────────────────────
// Thin HTTP adapter. Every endpoint returns the resource (or its default) on
// success and THROWS on failure — network error or non-2xx — so callers can
// distinguish "empty" from "server down". The store decides the fallback.
// Server (db.js) validates input — no client-side checks here.

// ── Native bridge (C app) ────────────────────────────────
// When running inside the GTK/WebKit native shell, transport goes through
// the "native" script message handler instead of fetch. In a plain browser
// (dev / fallback) the original fetch path below is used unchanged.
const _pending = new Map();
let _nativeSeq = 0;
window.__nativeResolve = (id, data, ok) => {
  const p = _pending.get(id);
  if (!p) return;
  _pending.delete(id);
  if (ok) p.resolve(data);
  else p.reject(new Error((data && data.error) || 'native call failed'));
};
const _hasNative = () =>
  !!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.native);
function _bridge(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++_nativeSeq;
    _pending.set(id, { resolve, reject });
    window.webkit.messageHandlers.native.postMessage(JSON.stringify({ id, method, params }));
  });
}
function _nativeRoute(httpMethod, path) {
  if (httpMethod === 'POST' && path === '/api/publishers/fetch-icon') return ['publishers.fetchIcon', null];
  const m = path.match(/^\/api\/(series|genres|publishers)(?:\/([^/]+))?$/);
  if (!m) return null;
  const verb = { GET: m[2] ? 'get' : 'list', POST: 'create', PUT: 'update', DELETE: 'delete' }[httpMethod];
  return [m[1] + '.' + verb, m[2] ? decodeURIComponent(m[2]) : null];
}
// Export/import live in the native shell next to the database file.
const NativeData = {
  async exportDb() {
    if (!_hasNative()) { toast('エクスポートはネイティブアプリ専用です'); return; }
    try { await _bridge('db.export', {}); toast('エクスポートしました'); }
    catch (e) { if (e.message !== 'cancelled') toast('エクスポート失敗: ' + e.message); }
  },
  async importDb() {
    if (!_hasNative()) { toast('インポートはネイティブアプリ専用です'); return; }
    try {
      const r = await _bridge('db.import', {});
      await Store.refresh();
      App.refresh();
      toast(`インポートしました（${r.series_count}作品）`);
    } catch (e) { if (e.message !== 'cancelled') toast('インポート失敗: ' + e.message); }
  },
  async mergeDb() {
    if (!_hasNative()) { toast('マージはネイティブアプリ専用です'); return; }
    try {
      const r = await _bridge('db.merge', {});
      await Store.refresh();
      App.refresh();
      toast(`マージしました（追加 ${r.series_added} / 更新 ${r.series_updated} 作品）`);
    } catch (e) { if (e.message !== 'cancelled') toast('マージ失敗: ' + e.message); }
  }
};

async function req(method, path, body) {
  if (_hasNative()) {
    const route = _nativeRoute(method, path);
    if (!route) throw new Error(`${method} ${path}: no native route`);
    const [bridgeMethod, id] = route;
    const params = { ...(body || {}) };
    if (id) params.id = id;
    return _bridge(bridgeMethod, params);
  }
  const res = await fetch(path, body === undefined ? undefined : {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status}`);
  return res.json();
}

const Api = {
  // series
  listSeries:   async () => (await req('GET', '/api/series')).series || [],
  createSeries:  async d => (await req('POST', '/api/series', d)).series || null,
  updateSeries:  async (id, d) => (await req('PUT', `/api/series/${id}`, d)).series || null,
  deleteSeries:  id => req('DELETE', `/api/series/${id}`),

  // genres
  listGenres:  async () => (await req('GET', '/api/genres')).genres || [],
  createGenre: async n => (await req('POST', '/api/genres', { name: n })).genre || null,
  updateGenre: async (id, n) => (await req('PUT', `/api/genres/${id}`, { name: n })).genre || null,
  deleteGenre: id => req('DELETE', `/api/genres/${id}`),

  // publishers
  listPublishers:    async () => (await req('GET', '/api/publishers')).publishers || [],
  createPublisher:   async (n, icon) => (await req('POST', '/api/publishers', { name: n, icon })).publisher || null,
  updatePublisher:   async (id, n, icon) => (await req('PUT', `/api/publishers/${id}`, { name: n, icon })).publisher || null,
  deletePublisher:   id => req('DELETE', `/api/publishers/${id}`),
  fetchPublisherIcon: async (url, base) => (await req('POST', '/api/publishers/fetch-icon', { url, base })).icon || '',

  // health
  async health() {
    if (_hasNative()) {
      try { await _bridge('ping', {}); return true; } catch { return false; }
    }
    try { return (await fetch('/api/health')).ok; }
    catch { return false; }
  }
};
