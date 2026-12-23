// Finds the verse someone is talking about from the words they use, not
// just exact quotes: "the man Isaac sowed in the land" → Genesis 26:12.
//
// Every KJV verse is indexed by its telling words (archaic forms mapped to
// modern ones and endings trimmed, as in quoteMatch). A sentence is scored
// against them with rare words counting most (Isaac, sowed, hundredfold)
// and common ones barely at all (land, man, said). Speech-to-text often
// mishears Bible words ("sowed" → "sold", "waxed" → "wasp"), so each spoken
// word also counts, more weakly, for Bible words that look and sound like it.
// Offline, no AI, a few milliseconds.
const { getDb } = require('./bibleDb');
const { words } = require('./quoteMatch');
const background = require('./background');
const cache = require('./searchCache');

const STOP = new Set(('the and of to in that he i a it is for be shall his they them you your my me we us our with not all was who this him ' +
  'but from as are have has will so on at by then there their what when were an or if no yes out up also upon do does did had her she ' +
  'its into than these those thing one now come came let say says said go went unto thee thou ye thy o oh am an any can could would should ' +
  'um uh okay ok yeah church please amen hallelujah alright right know just like gonna wanna really very because about been being ' +
  'here where how why more most some such only own same other another every each again over under even well').split(' ').map(w => words(w)[0]).filter(Boolean));

let verses = null;   // [{ book, chapter, verse, len }]
let postings = null; // stem -> Int32Array of verse ids
let idf = null;      // stem -> weight
let vocab = null;    // [stem] (for near matches)
let avgLen = 1;
let building = null; // { done } while the index is being made ready
const remembered = new Map(); // words looked up lately -> what was found: live words come again and again

function contentWords(text) { return words(text).filter(w => w.length > 1 && !STOP.has(w) && !/^\d+$/.test(w)); }

// Modern wording too: preachers quote the NIV / NKJV as often as the KJV.
// A free modern translation stored on this computer (BSB reads close to the
// NIV; WEB otherwise) adds its words to each verse, so "who gives me
// strength" finds Philippians 4:13 as well as "which strengtheneth me".
const MODERN_CODES = ['BSB', 'WEB', 'MSB'];
function modernEdition() {
  const count = getDb().prepare('SELECT COUNT(*) AS n FROM verses WHERE translation = ?');
  return MODERN_CODES.find(code => count.get(code).n > 30000) || null;
}

// A slice at a time (see background.js)
function* buildSteps(modern) {
  const db = getDb();
  const list = [], lists = new Map();
  let total = 0;
  yield;
  for (const { book_num } of db.prepare(`SELECT DISTINCT book_num FROM verses WHERE translation = 'KJV' ORDER BY book_num`).all()) {
    const rows = db.prepare(`SELECT book, chapter, verse, text FROM verses WHERE translation = 'KJV' AND book_num = ? ORDER BY chapter, verse`).all(book_num);
    const extras = new Map(modern ? db.prepare('SELECT chapter, verse, text FROM verses WHERE translation = ? AND book_num = ?')
      .all(modern, book_num).map(r => [r.chapter + '|' + r.verse, r.text]) : []);
    yield;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i], id = list.length;
      const extra = extras.get(r.chapter + '|' + r.verse);
      const distinct = new Set(contentWords(r.text + (extra ? ' ' + extra : '')));   // KJV and modern wording share most words: count each once
      list.push({ book: r.book, bookNum: book_num, chapter: r.chapter, verse: r.verse, len: distinct.size || 1, count: distinct.size });
      total += distinct.size;
      for (const w of distinct) { const l = lists.get(w); if (l) l.push(id); else lists.set(w, [id]); }
      if (i % 100 === 99) yield;
    }
  }
  // One run of verse numbers for all words, and where each word's part begins
  const vocab = [...lists.keys()], starts = new Uint32Array(vocab.length + 1);
  vocab.forEach((w, i) => { starts[i + 1] = starts[i] + lists.get(w).length; });
  yield;
  const ids = new Uint16Array(total);
  for (let i = 0; i < vocab.length; i++) { ids.set(lists.get(vocab[i]), starts[i]); if (i % 2000 === 1999) yield; }
  return { list, vocab, starts, ids, total };
}

function use({ list, vocab: all, starts, ids, total }) {
  const N = list.length, nextPostings = new Map(), nextIdf = new Map();
  for (let i = 0; i < all.length; i++) {
    const n = starts[i + 1] - starts[i];
    nextPostings.set(all[i], ids.subarray(starts[i], starts[i + 1]));
    nextIdf.set(all[i], weigh(n, N));
  }
  nearCache.clear(); remembered.clear();
  verses = list; idf = nextIdf; avgLen = total / Math.max(1, N) || 1; vocab = all;
  postings = nextPostings;
}
const weigh = (n, N) => Math.log(1 + (N - n + 0.5) / (n + 0.5));

// From the index kept on disk if it is of this very text, otherwise built in
// the background
function ready() {
  if (postings) return Promise.resolve();
  if (!building) {
    const job = building = {};
    job.done = prepare(job).finally(() => { if (building === job) building = null; });
  }
  return building.done;
}
async function prepare(job) {
  const modern = modernEdition(), codes = modern ? ['KJV', modern] : ['KJV'];
  const print = await background.run(cache.fingerprint(codes));
  if (building !== job) return;    // the text was replaced meanwhile
  const kept = await cache.load('finder', print);
  if (building !== job) return;
  if (kept) {
    const [ids, starts, places, info] = kept, at = new Uint16Array(places), { vocab: all, books } = JSON.parse(Buffer.from(info).toString());
    const list = new Array(at.length / 4);
    let total = 0;
    for (let i = 0, j = 0; i < list.length; i++, j += 4) {
      list[i] = { book: books[at[j]], bookNum: at[j], chapter: at[j + 1], verse: at[j + 2], len: at[j + 3] || 1 };
      total += at[j + 3];
    }
    return use({ list, vocab: all, starts: new Uint32Array(starts), ids: new Uint16Array(ids), total });
  }
  const built = await background.run(buildSteps(modern));
  if (building !== job) return;
  use(built);
  console.log(`[Finder] Indexed ${built.list.length} verses (KJV${modern ? ' + ' + modern : ''} wording), ${built.vocab.length} word stems`);
  if (await background.run(cache.fingerprint(codes)) !== print) return;
  const at = new Uint16Array(built.list.length * 4), books = {};
  built.list.forEach((v, i) => { books[v.bookNum] = v.book; at[i * 4] = v.bookNum; at[i * 4 + 1] = v.chapter; at[i * 4 + 2] = v.verse; at[i * 4 + 3] = v.count; });
  const bytes = a => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
  await cache.save('finder', print, [bytes(built.ids), bytes(built.starts), bytes(at), Buffer.from(JSON.stringify({ vocab: built.vocab, books }))]);
}
const isReady = () => Boolean(postings);
function warmUp() { ready().catch(err => console.error('[Finder] Index failed:', err.message)); }
// The editions the index was read from were replaced (import, restore)
function invalidate(code) {
  if (code && code !== 'KJV' && !MODERN_CODES.includes(code)) return;
  postings = null; building = null; nearCache.clear(); remembered.clear();
  if (code) warmUp();
}

// Edit distance, capped (stops early once over max)
function distance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < best) best = cur[j];
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

// A spoken word → Bible words it may be: itself, plus near spellings that
// start with the same letter ("sold" → "sow", "wasp" → "wax")
const nearCache = new Map();
function variants(w) {
  if (!postings) return [];
  if (nearCache.has(w)) return nearCache.get(w);
  const out = [];
  if (postings.has(w)) out.push([w, 1]);
  if (w.length >= 3) {
    const max = w.length >= 5 ? 2 : (w.length >= 4 ? 2 : 1);
    for (const v of vocab) {
      if (v === w || v[0] !== w[0] || v.length < 3) continue;
      const d = distance(w, v, max);
      if (d <= max) out.push([v, d === 1 ? 0.55 : 0.3]);
    }
  }
  if (nearCache.size > 5000) nearCache.clear();
  nearCache.set(w, out);
  return out;
}

// Returns up to `limit` verses: [{ book, chapter, verse, score, confidence, matched }]
// confidence (0–1): how much of what was said is explained by the verse,
// weighted by how telling each word is.
// Empty while the index is not ready (isReady).
function find(text, limit = 5) {
  if (!postings) return [];
  const key = limit + '|' + text;
  if (!remembered.has(key)) {
    if (remembered.size > 200) remembered.clear();
    remembered.set(key, search(text, limit));
  }
  return remembered.get(key).map(r => ({ ...r }));
}
function search(text, limit) {
  const said = [...new Set(contentWords(text))].slice(-40);
  if (!said.length) return [];
  const scores = new Map(); // id -> { s, m: Map(word -> weight) }
  let possible = 0;
  for (const w of said) {
    const vs = variants(w);
    if (!vs.length) continue;
    const top = Math.max(...vs.map(([v, k]) => idf.get(v) * k));
    possible += Math.min(top, idf.get(vs[0][0]) || top);
    const seen = new Map(); // id -> best contribution for this spoken word
    for (const [v, k] of vs) {
      const weight = idf.get(v) * k;
      if (weight < 0.8) continue; // common words through a near match: noise
      for (const id of postings.get(v)) if ((seen.get(id) || 0) < weight) seen.set(id, weight);
    }
    for (const [id, weight] of seen) {
      let e = scores.get(id);
      if (!e) scores.set(id, e = { s: 0, n: 0 });
      e.s += weight; e.n++;
    }
  }
  if (!possible) return [];
  const ranked = [];
  for (const [id, e] of scores) {
    if (e.n < 2 && said.length > 1) continue;
    const v = verses[id];
    // short verses that are fully said shouldn't lose to long ones that merely contain the words
    const lenNorm = 0.75 + 0.25 * (v.len / avgLen);
    ranked.push({ id, score: e.s / lenNorm, raw: e.s, n: e.n });
  }
  ranked.sort((a, b) => b.score - a.score);
  return ranked.slice(0, limit).map(r => ({ book: verses[r.id].book, bookNum: verses[r.id].bookNum, chapter: verses[r.id].chapter, verse: verses[r.id].verse,
    score: Math.round(r.score * 100) / 100, confidence: Math.round(Math.min(1, r.raw / possible) * 100) / 100, words: r.n, len: verses[r.id].len }));
}

// How sure a result is, for live use:
//   'strong'  — show it like a named reference (many telling words, well
//               ahead of the next best verse)
//   'suggest' — offer it in the queue for the operator to confirm
//   null      — not enough to go on
// Tuned on paraphrases, misheard words and ordinary church talk
// (test/verseFinder.test.js).
function judge(results) {
  const [a, b] = results;
  if (!a) return null;
  const margin = b ? a.score / b.score : 9;
  if (a.score >= 22 && a.confidence >= 0.85 && a.words >= 5 && margin >= 1.5) return 'strong';
  if (a.score >= 14.5 && a.confidence >= 0.75 && a.words >= 3) return 'suggest';
  if (a.words === 2 && a.confidence === 1 && a.score >= 12 && margin >= 1.2) return 'suggest'; // short verses: "Jesus wept"
  // the whole of a very short verse was said ("Jesus wept" is all of John 11:35)
  if (a.words >= 2 && a.confidence === 1 && a.len <= a.words && a.score >= 9) return 'suggest';
  return null;
}

function verseText(book, chapter, verse) {
  const { getBookNum } = require('./bibleDb');
  const row = getDb().prepare(`SELECT text FROM verses WHERE translation = 'KJV' AND book_num = ? AND book = ? AND chapter = ? AND verse = ?`)
    .get(getBookNum(book), book, chapter, verse);
  return row && row.text;
}

module.exports = { find, judge, verseText, warmUp, ready, isReady, weigh, invalidate, contentWords, variants, weight: w => (idf && idf.get(w)) || 0, _reset: () => invalidate() };
