// Fill missing series covers from each series' publisher URL (og:image).
// Fallback map for sites that block scraping. Idempotent: only touches cover=''.
const Database = require('better-sqlite3');
const path = require('path');

const FALLBACK = {
  '女神と結婚して異世界新婚生活': 'https://m.media-amazon.com/images/I/61UX-d-mryL._SL500_.jpg' // Bookmeter vol.2 cover (Champion Cross 403s scrapers)
};
const UA = { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/124 Safari/537.36' };

async function ogImage(url) {
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const doc = await res.text();
  const m = doc.match(/property="og:image"\s+content="([^"]+)"/) || doc.match(/content="([^"]+)"\s+property="og:image"/);
  return m ? m[1].replace(/&amp;/g, '&') : null;
}

async function checkImage(url) {
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(15000) });
  return res.ok && (res.headers.get('content-type') || '').startsWith('image/');
}

(async () => {
  const db = new Database(path.join(__dirname, '..', 'yoyomi.db'));
  const rows = db.prepare("SELECT id, title, url FROM series WHERE cover = '' ORDER BY title").all();
  console.log(`missing covers: ${rows.length}`);
  const upd = db.prepare("UPDATE series SET cover = ? WHERE id = ? AND cover = ''");
  const tx = db.transaction(items => { for (const [id, cover] of items) upd.run(cover, id); });
  const found = [];
  for (const r of rows) {
    let cover = null, how = '';
    try { cover = await ogImage(r.url); how = 'og:image'; } catch (e) { console.log(`  ! ${r.title}: ${e.message}`); }
    if (!cover && FALLBACK[r.title]) { cover = FALLBACK[r.title]; how = 'fallback'; }
    if (!cover) { console.log(`  MISS ${r.title}`); continue; }
    if (!(await checkImage(cover))) { console.log(`  BAD-IMAGE ${r.title}: ${cover}`); continue; }
    found.push([r.id, cover]);
    console.log(`  OK [${how}] ${r.title}\n     ${cover}`);
  }
  tx(found);
  console.log(`updated ${found.length}/${rows.length}; still missing:`,
    db.prepare("SELECT COUNT(*) c FROM series WHERE cover = ''").get().c);
  db.close();
})();
