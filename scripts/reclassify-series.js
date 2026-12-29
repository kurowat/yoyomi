// Reclassify series_genres to actual genres (mapping approved 2026-12-28).
// Usage: node scripts/reclassify-series.js [--dry]
const Database = require('better-sqlite3');
const path = require('path');

const DRY = process.argv.includes('--dry');
const db = new Database(path.join(__dirname, '..', 'yoyomi.db'));
db.pragma('foreign_keys = ON');

// title -> genres (primary first, max 3)
const MAP = {
  "Shut Up, Evil Dragon! I don't want to raise a child with you anymore": ['ファンタジー', '癒し', 'コメディ'],
  'うちの会社の小さい先輩の話': ['恋愛・ラブコメ', 'コメディ', '日常'],
  'せいぶつ部の田辺くん': ['恋愛・ラブコメ', '学園', 'コメディ'],
  'となりの黒川さん': ['恋愛・ラブコメ', '学園', '青春'],
  'のあ先輩はともだち。': ['恋愛・ラブコメ', '学園', 'コメディ'],
  'ひとりぼっちの異世界攻略': ['異世界', 'ファンタジー', 'アクション'],
  'もうやめて回復しないで賢者様！': ['異世界', 'アクション', 'コメディ'],
  'イジメとカエルとママと復讐': ['ドラマ', 'エロ'],
  'クセ強彼女は床にいざなう': ['恋愛・ラブコメ', 'エロ', 'コメディ'],
  'ゲーム世界転生〈ダン活〉': ['異世界', 'ファンタジー', '冒険'],
  'ゲーム中盤で死ぬ悪役貴族に転生したので、外れスキル【テイム】を駆使して最強を目指してみた': ['異世界', 'ファンタジー', 'アクション'],
  'シャングリラ・フロンティア': ['ファンタジー', 'アクション', 'コメディ'],
  'デリヘル呼んだら元同級生が来た': ['恋愛・ラブコメ', 'エロ', 'コメディ'],
  'ネトゲの嫁が人気アイドルだった': ['恋愛・ラブコメ', 'コメディ'],
  'ペンの夢に紅をさす': ['恋愛・ラブコメ', 'エロ'],
  'レベル上げ厨、ダンジョンで無双する': ['ファンタジー', 'アクション', '冒険'],
  '一式さんは恋を知りたい。': ['恋愛・ラブコメ', '学園', '青春'],
  '久住くん、空気読めてますか？': ['恋愛・ラブコメ', '学園', 'コメディ'],
  '保知矢さんはあまりある': ['恋愛・ラブコメ'],
  '俺がいないとすぐ××る儚木かすみ': ['恋愛・ラブコメ', 'エロ', '青春'],
  '元悪役令嬢とＳ級冒険者のほのぼの街暮らし': ['ファンタジー', '恋愛・ラブコメ', '日常'],
  '処刑された死に戻りの第六王子は故国を捨て、隣国のギロチン皇女と復讐を誓う': ['ファンタジー', 'アクション', 'ドラマ'],
  '勇者の元仲間夫婦は田舎でのんびり幸せに暮らす': ['異世界', '日常', '恋愛・ラブコメ'],
  '地雷なんですか？地原さん': ['恋愛・ラブコメ', '学園', 'コメディ'],
  '奇世界トラバース': ['ファンタジー', '冒険', '恋愛・ラブコメ'],
  '女神と結婚して異世界新婚生活': ['異世界', '恋愛・ラブコメ', '日常'],
  '妹が「いらない」と捨てた伯爵様と結婚したのに、今更返せと言われても困ります': ['ファンタジー', '恋愛・ラブコメ', '宮廷・令嬢'],
  '婚約破棄された公爵令嬢は令嬢の仮面を脱ぎ捨てる': ['宮廷・令嬢', 'ファンタジー', '恋愛・ラブコメ'],
  '学校の屋上から飛び降りようとしている美少女に「どうせ死ぬなら最後に俺の童貞をもらってくれ」と言ってみたらOKされた。': ['恋愛・ラブコメ', '学園', 'コメディ'],
  '完全回避ヒーラーの軌跡': ['異世界', 'ファンタジー', 'アクション'],
  '愛しすぎる新妻': ['恋愛・ラブコメ'],
  '最強で最速の無限レベルアップ': ['異世界', 'アクション', 'ファンタジー'],
  '栽培チートで最強菜園': ['異世界', '日常', 'ファンタジー'],
  '氷の姫は小さな陽だまりでとかされたい': ['ファンタジー', '恋愛・ラブコメ', '癒し'],
  '流行りのVRMMOで闇医者ロールプレイしてたら人気配信者に晒されました': ['ファンタジー', 'アクション', 'コメディ'],
  '無双ゲーに転生したと思ったら、どうやらここはハードな鬱ゲーだったらしい': ['異世界', 'ファンタジー', 'アクション'],
  '煽り系ゲーム配信者（20歳）、配信の切り忘れによりいい人バレする。': ['コメディ', '日常', '恋愛・ラブコメ'],
  '生徒会にも穴はある！': ['恋愛・ラブコメ', '学園', 'エロ'],
  '田んぼで拾った女騎士、田舎で俺の嫁だと思われている': ['ファンタジー', '恋愛・ラブコメ', '日常'],
  '百瀬アキラの初恋破綻中。': ['恋愛・ラブコメ', '学園', '青春'],
  '社長と酒と星': ['恋愛・ラブコメ', 'コメディ', '日常'],
  '私を養って！ 勇者さま': ['ファンタジー', '恋愛・ラブコメ', 'コメディ'],
  '絶対に働きたくないダンジョンマスターが惰眠をむさぼるまで': ['ファンタジー', 'コメディ', '日常'],
  '聖なる乙女と秘めごとを': ['恋愛・ラブコメ', 'ファンタジー', 'エロ'],
  '誰にも懐かない飛び級天才幼女が、俺にだけ甘えてくる理由': ['ファンタジー', '恋愛・ラブコメ', 'コメディ'],
  '転生したらスライムだった件': ['異世界', 'ファンタジー', 'アクション'],
  '転生先は北の辺境でしたが精霊のおかげでけっこう快適です': ['異世界', '日常', 'ファンタジー'],
  '辺境モブ貴族のウチに嫁いできた悪役令嬢が、めちゃくちゃできる良い嫁なんだが？': ['異世界', '恋愛・ラブコメ', '日常'],
  '追放された侯爵令嬢と行く冒険者生活': ['ファンタジー', '冒険', '恋愛・ラブコメ'],
  '陰キャの僕に罰ゲームで告白してきたはずのギャルが、どう見ても僕にベタ惚れです': ['恋愛・ラブコメ', '学園', 'コメディ'],
  '魔物の使い方を間違えている魔物使い': ['ファンタジー', 'コメディ', '冒険'],
  '魔術ギルド総帥～生まれ変わって今更やり直す2度目の学院生活': ['ファンタジー', '学園', '冒険']
};

const genreId = new Map(db.prepare('SELECT id, name FROM genres').all().map(g => [g.name, g.id]));
for (const names of Object.values(MAP))
  for (const n of names)
    if (!genreId.has(n)) { console.error('Unknown genre in MAP:', n); process.exit(1); }

const series = db.prepare('SELECT id, title FROM series').all();
const unmatched = series.filter(s => !(s.title in MAP));
if (unmatched.length) { console.error('Series not in MAP:', unmatched.map(s => s.title)); process.exit(1); }
if (Object.keys(MAP).length !== series.length)
  console.warn(`MAP entries (${Object.keys(MAP).length}) != series rows (${series.length})`);

const currentOf = sid => db.prepare(`SELECT g.name FROM series_genres sg JOIN genres g ON g.id = sg.genre_id
  WHERE sg.series_id = ? ORDER BY sg.position`).all(sid).map(r => r.name);

let changed = 0;
for (const s of series) {
  const before = currentOf(s.id).join(' | ') || '(none)';
  const after = MAP[s.title].join(' | ');
  if (before !== after) { changed++; console.log(`${s.title}\n  ${before}\n  -> ${after}`); }
}
console.log(`\n${changed}/${series.length} series change genres.`);

if (DRY) { console.log('--dry: no writes.'); process.exit(0); }

const tx = db.transaction(() => {
  const del = db.prepare('DELETE FROM series_genres WHERE series_id = ?');
  const ins = db.prepare('INSERT INTO series_genres (series_id, genre_id, position) VALUES (?, ?, ?)');
  for (const s of series) {
    del.run(s.id);
    MAP[s.title].forEach((name, i) => ins.run(s.id, genreId.get(name), i));
  }
});
tx();
console.log('applied. per-genre counts:');
for (const r of db.prepare(`SELECT g.name, COUNT(*) c FROM series_genres sg JOIN genres g ON g.id = sg.genre_id
  GROUP BY g.name ORDER BY c DESC`).all()) console.log(`  ${r.name}: ${r.c}`);
db.close();
