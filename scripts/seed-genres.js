// Seed general genres into yoyomi.db (idempotent: skips existing names).
// List derived from the owner's Bookmeter profile (334 volumes sampled).
const { getGenres, createGenre } = require('../db');

const NEW_GENRES = [
  'コメディ', '日常', '学園', '青春', '冒険',
  'ミステリー', '癒し', '宮廷・令嬢', 'ドラマ'
];

const existing = new Set(getGenres().map(g => g.name.toLowerCase()));
for (const name of NEW_GENRES) {
  if (existing.has(name.toLowerCase())) { console.log('skip (exists):', name); continue; }
  const g = createGenre(name);
  console.log('added:', g.name, g.id);
}
console.log('total genres:', getGenres().length);
