const express = require('express');
const path = require('path');
const fs = require('fs');
const {
  getSeries, getSeriesById, createSeries, updateSeries, deleteSeries,
  getGenres, createGenre, updateGenre, deleteGenre,
  getPublishers, createPublisher, updatePublisher, deletePublisher, publisherAssetsDir
} = require('./db');

const app = express();
app.use(express.json({ limit: '10mb' }));

// ── Pages (no-cache) ─────────────────────────────────────
app.get(['/', '/reading'], (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.sendFile(path.join(__dirname, 'index.html'));
});

// ── Health check ─────────────────────────────────────────
app.get('/api/health', (req, res) => res.json({ ok: true }));

// ── Series CRUD ──────────────────────────────────────────
app.get('/api/series', (req, res) => res.json({ series: getSeries() }));

app.get('/api/series/:id', (req, res) => {
  const series = getSeriesById(req.params.id);
  if (!series) return res.status(404).json({ error: 'Not found' });
  res.json({ series });
});

app.post('/api/series', (req, res) => res.status(201).json({ series: createSeries(req.body) }));
app.put('/api/series/:id', (req, res) => res.json({ series: updateSeries(req.params.id, req.body) }));
app.delete('/api/series/:id', (req, res) => { deleteSeries(req.params.id); res.json({ ok: true }); });

// ── Genres CRUD ──────────────────────────────────────────
app.get('/api/genres', (req, res) => res.json({ genres: getGenres() }));
app.post('/api/genres', (req, res) => res.status(201).json({ genre: createGenre(req.body.name) }));
app.put('/api/genres/:id', (req, res) => res.json({ genre: updateGenre(req.params.id, req.body.name) }));
app.delete('/api/genres/:id', (req, res) => { deleteGenre(req.params.id); res.json({ ok: true }); });

// ── Publishers CRUD ─────────────────────────────────────

app.get('/api/publishers', (req, res) => res.json({ publishers: getPublishers() }));
app.post('/api/publishers', (req, res) => res.status(201).json({ publisher: createPublisher(req.body.name, req.body.icon) }));
app.put('/api/publishers/:id', (req, res) => res.json({ publisher: updatePublisher(req.params.id, req.body.name, req.body.icon) }));
app.delete('/api/publishers/:id', (req, res) => { deletePublisher(req.params.id); res.json({ ok: true }); });

// Fetch a site's icon by URL (Google favicon service by domain), store locally.
app.post('/api/publishers/fetch-icon', async (req, res) => {
  const raw = String(req.body.url || '');
  const base = String(req.body.base || '').replace(/[^a-zA-Z0-9-_]/g, '') || 'publisher';
  let domain = '';
  try { domain = new URL(raw.startsWith('http') ? raw : 'https://' + raw).hostname; } catch {}
  if (!domain) return res.status(400).json({ error: 'invalid url' });
  const favUrl = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`;
  const upstream = await fetch(favUrl, { headers: { 'User-Agent': 'Mozilla/5.0' } }).catch(() => null);
  if (!upstream || !upstream.ok) return res.status(502).json({ error: 'icon fetch failed' });
  const buf = Buffer.from(await upstream.arrayBuffer());
  const type = upstream.headers.get('content-type') || '';
  if (buf.length < 100 || !type.startsWith('image/')) return res.status(502).json({ error: 'no icon found' });
  fs.mkdirSync(publisherAssetsDir(), { recursive: true });
  const file = `${base}.png`;
  fs.writeFileSync(path.join(publisherAssetsDir(), file), buf);
  res.json({ icon: file });
});

// ── Static files (after API routes) ──────────────────────
// Runtime publisher icons live beside the DB; bundled ones in the repo.
// Data-dir mount first so user-fetched icons win over bundled defaults.
app.use('/assets/publishers', express.static(publisherAssetsDir()));
app.use(express.static(__dirname));

// Sync throws in route handlers land here (Express 4 auto-forwards them)
app.use((err, req, res, next) => {
  console.error(err.message);
  res.status(500).json({ error: err.message });
});

// ponytail: EADDRINUSE retry instead of a pre-probe (the probe had a TOCTOU race)
function listen(port) {
  const server = app.listen(port, () => console.log(`Server running at http://localhost:${port}`));
  server.on('error', err => {
    if (err.code === 'EADDRINUSE' && port !== 3001) { server.close(); listen(3001); }
    else throw err;
  });
}
listen(parseInt(process.env.PORT, 10) || 3000);
