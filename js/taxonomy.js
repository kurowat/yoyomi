// Shared genre/tag manager: one modal, two tabs, config-driven kinds.
// Replaces the former genres.js/tags.js pair (identical flow, different data).
const TAXONOMY = {
  genre: {
    label: 'ジャンル',
    list: () => Data.getGenres(),
    get: id => Data.getGenre(id),
    add: n => Data.addGenre(n),
    update: (id, n) => Data.updateGenre(id, n),
    del: id => Data.deleteGenre(id),
    field: s => s.genre_ids || [],
    blockDelete: true // RESTRICT in DB: deleting an in-use genre is refused
  },
  publisher: {
    label: '出版社',
    list: () => Data.getPublishers(),
    get: id => Data.getPublisher(id),
    add: (n, icon) => Data.addPublisher(n, icon),
    update: (id, n, icon) => Data.updatePublisher(id, n, icon),
    del: id => Data.deletePublisher(id),
    field: s => s.publishers || [],
    blockDelete: false // cascade: unlink from series (confirmed with count)
  }
};

const Taxonomy = {
  kind: 'genre',
  editingId: null,

  cfg() { return TAXONOMY[this.kind]; },

  open(kind) {
    this.kind = kind || 'genre';
    this.editingId = null;
    this.syncTabs();
    this.resetForm();
    this.renderList();
    document.getElementById('modal-taxonomy').classList.add('open');
    setTimeout(() => document.getElementById('taxonomy-name').focus(), 100);
  },

  switchTab(kind) {
    if (kind === this.kind) return;
    this.kind = kind;
    this.editingId = null;
    this.syncTabs();
    this.resetForm();
    this.renderList();
  },

  syncTabs() {
    document.querySelectorAll('.taxonomy-tab').forEach(b =>
      b.classList.toggle('selected', b.dataset.kind === this.kind));
    const row = document.getElementById('taxonomy-url-row');
    if (row) row.style.display = this.kind === 'publisher' ? 'block' : 'none';
  },

  resetForm() {
    document.getElementById('taxonomy-title').textContent = `${this.cfg().label}管理`;
    document.getElementById('taxonomy-id').value = '';
    document.getElementById('taxonomy-name').value = '';
    const urlEl = document.getElementById('taxonomy-url');
    if (urlEl) urlEl.value = '';
    document.getElementById('taxonomy-submit').textContent = '追加';
    document.getElementById('taxonomy-cancel').style.display = 'none';
  },

  countFor(item) {
    return Data.getSeries().filter(s => this.cfg().field(s).includes(item.id)).length;
  },

  renderList() {
    const cfg = this.cfg();
    const container = document.getElementById('taxonomy-list');
    const items = cfg.list();
    if (items.length === 0) {
      container.innerHTML = `<div class="empty-state"><p>${cfg.label}がありません。</p></div>`;
      return;
    }
    container.innerHTML = items.map(item => {
      const count = this.countFor(item);
      const inUse = count > 0;
      const editing = this.editingId === item.id;
      const meta = cfg.blockDelete
        ? `${count}作品 ${inUse ? '' : '· 未使用'}`
        : `${count}作品`;
      const deleteAttrs = cfg.blockDelete && inUse ? 'disabled title="使用中のため削除できません"' : '';
      return `
      <div class="list-item${editing ? ' editing' : ''}">
        <div class="list-item-info">
          <span class="list-item-name">${Series.esc(item.name)}</span>
          <span class="list-item-meta">${meta}</span>
        </div>
        <div class="btn-group">
          <button class="btn btn-sm" onclick="Taxonomy.startEdit('${item.id}')">編集</button>
          <button class="btn btn-sm btn-danger" onclick="Taxonomy.handleDelete('${item.id}')" ${deleteAttrs}>削除</button>
        </div>
      </div>`;
    }).join('');
  },

  startEdit(id) {
    const item = this.cfg().get(id);
    if (!item) return;
    this.editingId = id;
    document.getElementById('taxonomy-title').textContent = `${this.cfg().label}を編集`;
    document.getElementById('taxonomy-id').value = id;
    document.getElementById('taxonomy-name').value = item.name;
    document.getElementById('taxonomy-submit').textContent = '更新';
    document.getElementById('taxonomy-cancel').style.display = 'inline-flex';
    this.renderList();
    setTimeout(() => document.getElementById('taxonomy-name').focus(), 100);
  },

  cancelEdit() {
    this.editingId = null;
    this.resetForm();
    this.renderList();
  },

  async handleSubmit(e) {
    e.preventDefault();
    const cfg = this.cfg();
    const id = document.getElementById('taxonomy-id').value;
    const name = document.getElementById('taxonomy-name').value.trim();
    if (!name) return;
    let icon;
    if (this.kind === 'publisher') {
      const url = document.getElementById('taxonomy-url')?.value.trim();
      if (url) {
        try {
          const base = id || new URL(url.startsWith('http') ? url : 'https://' + url).hostname.replace(/[^a-zA-Z0-9-]/g, '-');
          icon = await Api.fetchPublisherIcon(url, base);
        } catch (e) { alert('アイコンを取得できませんでした: ' + e.message); return; }
      }
    }
    if (id) {
      await cfg.update(id, name, icon);
    } else {
      if (cfg.list().some(i => i.name.toLowerCase() === name.toLowerCase())) {
        alert(`同じ名前の${cfg.label}が既に存在します。`);
        return;
      }
      await cfg.add(name, icon);
    }
    this.cancelEdit();
  },

  async handleDelete(id) {
    const cfg = this.cfg();
    const item = cfg.get(id);
    if (!item) return;
    const count = this.countFor(item);
    if (cfg.blockDelete && count > 0) {
      alert(`この${cfg.label}は${count}作品で使用中のため削除できません。`);
      return;
    }
    const confirmMsg = cfg.blockDelete
      ? `「${item.name}」を削除しますか？`
      : `「${item.name}」を削除しますか？（${count}作品から削除されます）`;
    if (!confirm(confirmMsg)) return;
    await cfg.del(id);
    this.renderList();
  }
};

// Backwards-compatible aliases for any remaining inline handlers.
const Genres = {
  openModal: () => Taxonomy.open('genre'),
  cancelEdit: () => Taxonomy.cancelEdit(),
  handleSubmit: e => Taxonomy.handleSubmit(e)
};
const Tags = {
  openModal: () => Taxonomy.open('publisher'),
  cancelEdit: () => Taxonomy.cancelEdit(),
  handleSubmit: e => Taxonomy.handleSubmit(e)
};
