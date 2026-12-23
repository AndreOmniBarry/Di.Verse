// Recognises verses the preacher quotes without naming them
// ("I wish above all things that thou mayest prosper" → 3 John 1:2) by
// matching runs of words against the full KJV stored in bible.db.
// Offline, no AI, and a few milliseconds per sentence.
//
// Every verse is broken into overlapping 4-word phrases. Phrases found in
// many verses ("and it came to", "saith the lord of") are dropped, so what's
// left is specific: five matching phrases means about eight consecutive words
// quoted exactly, which pins the verse down.
const { getDb } = require('./bibleDb');
const sqlite = require('./sqlite');

const background = require('./background');
const cache = require('./searchCache');

// The indexes here take seconds to build on a small laptop, so they are built
// in the background (services/background.js) and kept on disk for the next
// start (services/searchCache.js). Nothing here ever builds one while someone
// waits: match() and matchIndexed() say so when theirs is not ready, and
// services/bibleScan.js reads the Bible directly until it is.

const SHINGLE = 4;
const COMMON_LIMIT = 25;   // phrase in more verses than this = too common to count
const STRONG_HITS = 5;     // ≈ 8 consecutive words quoted: confident enough to show
const WEAK_HITS = 4;       // ≈ 7 words: suggest, operator decides

let verses = null;  // [{ book, chapter, verse }]
let index = null;   // { keys: Float64Array } sorted phrase number * 65536 + verse id
let building = null; // { done } while the index is being made ready
let remembered = new Map(); // words looked up lately -> their verses: live words are sent again and again as they grow

// Old and new wording meet in the middle: "which strengtheneth me" and
// "who strengthens me" both become "who strengthen me". Archaic words are
// mapped to modern ones and endings are trimmed, on the Bible text and on
// what was said alike.
const MODERN = {
  thou: 'you', thee: 'you', ye: 'you', thy: 'your', thine: 'your', unto: 'to', art: 'are',
  hath: 'has', hast: 'have', doth: 'does', dost: 'do', shalt: 'shall', wilt: 'will', saith: 'says',
  spake: 'spoke', which: 'who', whosoever: 'whoever', amongst: 'among', yea: 'yes', nay: 'no',
  shew: 'show', shewed: 'showed', wherefore: 'therefore', thereof: 'of', mine: 'my', whom: 'who',
};
function stem(w) {
  if (w.length > 4) {
    const m = w.match(/^(.{3,}?)(eth|est|ing|ed|es|s)$/);
    if (m) w = m[1];
  }
  return w.length > 3 ? w.replace(/e$/, '') : w;
}
function words(text) {
  return String(text).toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map(stemOf);
}
// The same few thousand words make up the whole Bible: work each out once
const stems = new Map();
function stemOf(w) {
  let s = stems.get(w);
  if (s === undefined) {
    s = stem(Object.hasOwn(MODERN, w) ? MODERN[w] : w);
    if (stems.size > 60000) stems.clear();
    stems.set(w, s);
  }
  return s;
}

// Manual phrase search has a different job from sermon quote detection: the
// operator typed these words deliberately, so an exact phrase in the selected
// installed edition must outrank every approximate KJV candidate. Normalise
// punctuation and case, but do not stem words: this is an exact word sequence.

function exactWords(text) {
  return String(text).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean);
}

function editionCode(translation) {
  return String(translation || 'KJV').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || 'KJV';
}

function containsSequence(haystack, needle) {
  if (needle.length > haystack.length) return false;
  outer: for (let i = 0; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (haystack[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
}

// Exact manual search uses an FTS5 index of the selected edition: a small
// database of its own, never bible.db (which is not edited or migrated for
// it). It holds only where words are, not the wording: every verse it points
// to is read from the Bible and compared again before it is returned, so an
// index can never put old or wrong words in front of anyone. Three editions
// are kept open; letting one go is closing it.
const OPEN_EDITIONS = 3;
let phraseSource = null;      // the bible.db connection the indexes belong to
let phraseEngine = null;      // false: this SQLite has no FTS5
const phraseReady = new Map();     // code -> its database
const phraseBuilding = new Map();  // code -> { done, db }
const closeDb = db => { try { if (db) db.close(); } catch (e) {} };

function dropPhrases() {
  const open = [...phraseReady.values(), ...[...phraseBuilding.values()].map(job => job.db)];
  phraseReady.clear();
  phraseBuilding.clear();
  open.forEach(closeDb);
}
function phrasesPossible() {
  if (phraseSource !== getDb()) { dropPhrases(); phraseSource = getDb(); }
  if (phraseEngine === null) {
    let db;
    try { db = sqlite.open(''); db.exec("CREATE VIRTUAL TABLE t USING fts5(text, content = '')"); phraseEngine = true; }
    catch (err) { phraseEngine = false; console.warn('[Quotes] SQLite FTS5 unavailable; phrases are looked for in the text itself:', err.message); }
    closeDb(db);
  }
  return phraseEngine;
}

const FTS_BATCH = 250;
const placeOf = r => r.book_num * 1e6 + r.chapter * 1e3 + r.verse;
function* phraseSteps(job, code) {
  const { db } = job;
  db.exec("CREATE VIRTUAL TABLE phrases USING fts5(text, content = '', tokenize = 'unicode61 remove_diacritics 2')");
  const put = db.prepare('INSERT INTO phrases (rowid, text) VALUES (?, ?)');
  const read = getDb().prepare(`SELECT book_num, chapter, verse, text FROM verses
    WHERE translation = ? AND book_num = ? AND COALESCE(substr(source, 1, 3), '') != 'ai_' AND length(trim(text)) > 0
    ORDER BY chapter, verse`);
  let last = 0;
  for (let book = 1; book <= 66; book++) {
    const rows = read.all(code, book);
    for (let i = 0; i < rows.length; i += FTS_BATCH) {
      if (phraseBuilding.get(code) !== job) return;   // dropped meanwhile (import, restore)
      db.exec('BEGIN');
      for (const r of rows.slice(i, i + FTS_BATCH)) {
        if (placeOf(r) === last) continue;
        last = placeOf(r);
        put.run(last, r.text.replace(/['’]/g, ''));   // as in exactWords()
      }
      db.exec('COMMIT');
      yield;
    }
  }
}

async function preparePhrases(job, code) {
  const mine = () => phraseBuilding.get(code) === job;
  const print = await background.run(cache.fingerprint([code]));
  if (!mine()) return;
  const kept = await cache.phrases(code, print);
  if (!mine()) return;
  if (kept) {
    try {
      job.db = sqlite.open(kept, { readonly: true });
      job.db.prepare('SELECT rowid FROM phrases WHERE phrases MATCH ? LIMIT 1').all('"the"');
    } catch (err) { closeDb(job.db); job.db = null; }
  }
  if (!job.db) {
    const tmp = cache.ready() ? cache.temporary('phrases_' + code) : '';   // '' = in memory only
    job.db = sqlite.open(tmp);
    job.db.exec('PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF');
    await background.run(phraseSteps(job, code));
    if (!mine()) { closeDb(job.db); if (tmp) require('node:fs').rmSync(tmp, { force: true }); return; }
    if (tmp && await background.run(cache.fingerprint([code])) === print && mine()) {
      closeDb(job.db);
      job.db = null;
      const file = await cache.keepPhrases(code, print, tmp).catch(err => {   // disk full: use it where it is
        console.warn('[Quotes] The phrase index of ' + code + ' is not kept:', err.message);
        return tmp;
      });
      if (!mine()) return;
      job.db = sqlite.open(file, { readonly: true });
    }
  }
  phraseBuilding.delete(code);
  phraseReady.set(code, job.db);
  while (phraseReady.size > OPEN_EDITIONS) {
    const oldest = phraseReady.keys().next().value;
    closeDb(phraseReady.get(oldest));
    phraseReady.delete(oldest);
  }
}

// In the background; resolves when the edition's phrases are indexed (or
// cannot be: the text itself is searched then)
async function readyTranslation(translation) {
  const code = editionCode(translation);
  if (!phrasesPossible()) return;
  if (phraseReady.has(code)) {
    const db = phraseReady.get(code);
    phraseReady.delete(code);
    phraseReady.set(code, db);   // most recently used last
    return;
  }
  let job = phraseBuilding.get(code);
  if (!job) {
    job = { db: null };
    phraseBuilding.set(code, job);
    job.done = preparePhrases(job, code).catch(err => {
      closeDb(job.db);
      if (phraseBuilding.get(code) !== job) return;
      phraseBuilding.delete(code);
      console.warn('[Quotes] Could not index the phrases of ' + code + ':', err.message);
    });
  }
  return job.done;
}
const translationReady = translation => phraseReady.has(editionCode(translation)) && phraseSource === getDb();
function warmUpTranslation(translation) { readyTranslation(translation); }

const asResult = (row, code) => {
  const verseEnd = Number(row.verse_end || row.verse);
  return { book: row.book, chapter: row.chapter, verse: Number(row.verse), verseEnd, text: row.text, translation: code,
    reference: row.book + ' ' + row.chapter + ':' + row.verse + (verseEnd > row.verse ? '-' + verseEnd : '') };
};

// The same words one after another in one installed edition, from its index.
// Only real stored wording (never ai_* rows). More than one stays ambiguous;
// the caller must not silently choose one. null: no index of it yet.
function matchIndexed(text, translation = 'KJV', limit = 5) {
  const needle = exactWords(text), code = editionCode(translation);
  if (needle.length < 2) return [];
  if (!translationReady(code)) return null;
  try {
    const places = phraseReady.get(code).prepare('SELECT rowid AS place FROM phrases WHERE phrases MATCH ? ORDER BY rowid LIMIT 50').all('"' + needle.join(' ') + '"');
    const read = getDb().prepare(`SELECT book, chapter, verse, COALESCE(NULLIF(verse_end, 0), verse) AS verse_end, text FROM verses
      WHERE translation = ? AND book_num = ? AND chapter = ? AND verse = ? AND COALESCE(substr(source, 1, 3), '') != 'ai_' LIMIT 1`);
    const out = [];
    for (const { place } of places) {
      const row = read.get(code, Math.floor(place / 1e6), Math.floor(place / 1e3) % 1e3, place % 1e3);
      if (row && containsSequence(exactWords(row.text), needle)) out.push(asResult(row, code));
      if (out.length === Math.max(1, Math.min(10, Number(limit) || 5))) break;
    }
    return out;
  } catch (err) {
    console.warn('[Quotes] The ' + code + ' phrase index failed; reading the text itself:', err.message);
    invalidatePhrases(code);
    return null;
  }
}

// The same, whether or not the edition is indexed yet
async function matchInTranslation(text, translation = 'KJV', limit = 5, opts) {
  const indexed = matchIndexed(text, translation, limit);
  return indexed || require('./bibleScan').phrase(exactWords(text), editionCode(translation), Math.max(1, Math.min(10, Number(limit) || 5)), opts);
}

// The words of `needle` in this order, however they are stored: a quick look
// before a verse's words are taken apart and compared
function containsPhrase(text, needle) { return containsSequence(exactWords(text), needle); }

function invalidatePhrases(code) {
  const open = [phraseReady.get(code), (phraseBuilding.get(code) || {}).db];
  phraseReady.delete(code);
  phraseBuilding.delete(code);
  open.forEach(closeDb);
}
// The stored text of an edition was replaced (import, removal)
function invalidateTranslation(translation) {
  const code = String(translation || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
  if (!code) return;
  invalidatePhrases(code);
  if (code === 'KJV') { dropIndex(); warmUp(); }
  require('./verseFinder').invalidate(code);
}
// All of it was (restore)
function invalidateAllTranslations() {
  dropPhrases();
  dropIndex();
  require('./verseFinder').invalidate();
}

// A phrase as a 32-bit number (FNV-1a over its words). Held as numbers, the
// index is a few megabytes instead of the ninety or so that a quarter of a
// million phrases take as text. Two phrases could share a number, but a verse
// needs four or five of its own phrases to count, so a stray one decides nothing.
function phraseNumbers(ws) {
  const out = new Set();
  for (let i = 0; i + SHINGLE <= ws.length; i++) {
    let h = 0x811c9dc5;
    for (let j = i; j < i + SHINGLE; j++) {
      const w = ws[j];
      for (let k = 0; k < w.length; k++) h = Math.imul(h ^ w.charCodeAt(k), 0x01000193);
      h = Math.imul(h ^ 32, 0x01000193);
    }
    out.add(h >>> 0);
  }
  return out;
}

const VERSE_IDS = 65536;   // more than the verses in any one edition
function* buildSteps() {
  const db = getDb();
  const list = [];
  let keys = new Float64Array(1 << 19), n = 0;
  for (const { book_num } of db.prepare(`SELECT DISTINCT book_num FROM verses WHERE translation = 'KJV' ORDER BY book_num`).all()) {
    const rows = db.prepare(`SELECT book, chapter, verse, text FROM verses WHERE translation = 'KJV' AND book_num = ? ORDER BY chapter, verse`).all(book_num);
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i], id = list.length;
      if (id >= VERSE_IDS) throw new Error('too many KJV verses to index');
      list.push({ book: r.book, chapter: r.chapter, verse: r.verse });
      for (const p of phraseNumbers(words(r.text))) {
        if (n === keys.length) { const more = new Float64Array(n * 2); more.set(keys); keys = more; }
        keys[n++] = p * VERSE_IDS + id;
      }
      if (i % 100 === 99) yield;
    }
    yield;
  }
  // Sorted in runs, then merged, so no single step holds the server up
  const RUN = 1 << 15;
  let from = keys.slice(0, n), to = new Float64Array(n);
  for (let a = 0; a < n; a += RUN) { from.subarray(a, Math.min(n, a + RUN)).sort(); yield; }
  for (let size = RUN; size < n; size *= 2) {
    for (let a = 0; a < n; a += size * 2) {
      const mid = Math.min(n, a + size), end = Math.min(n, a + size * 2);
      let i = a, j = mid;
      for (let k = a; k < end; k++) {
        to[k] = i < mid && (j >= end || from[i] <= from[j]) ? from[i++] : from[j++];
        if ((k & 0x7fff) === 0x7fff) yield;
      }
    }
    [from, to] = [to, from];
  }
  return { list, keys: from };
}

// Verse ids holding this phrase; none if it is too common to tell anything
function versesWith(phrase) {
  const { keys } = index, first = phrase * VERSE_IDS;
  let lo = 0, hi = keys.length;
  while (lo < hi) { const mid = (lo + hi) >>> 1; if (keys[mid] < first) lo = mid + 1; else hi = mid; }
  const out = [];
  for (let i = lo; i < keys.length && keys[i] < first + VERSE_IDS; i++) {
    if (out.length === COMMON_LIMIT) return [];
    out.push(keys[i] - first);
  }
  return out;
}

// Resolves once quotes can be matched: from the index kept on disk if it is
// of this very text, otherwise built in the background
function ready() {
  if (index) return Promise.resolve();
  if (!building) {
    const job = building = {};
    job.done = prepare(job).finally(() => { if (building === job) building = null; });
  }
  return building.done;
}
async function prepare(job) {
  const print = await background.run(cache.fingerprint(['KJV']));
  if (building !== job) return;    // the text was replaced meanwhile
  const kept = await cache.load('quotes', print);
  if (building !== job) return;
  if (kept) {
    const [keys, places, books] = kept, at = new Uint16Array(places), names = JSON.parse(Buffer.from(books).toString());
    const list = new Array(at.length / 3);
    for (let i = 0; i < list.length; i++) list[i] = { book: names[at[i * 3]], chapter: at[i * 3 + 1], verse: at[i * 3 + 2] };
    use(list, new Float64Array(keys));
    return;
  }
  const built = await background.run(buildSteps());
  if (building !== job) return;
  use(built.list, built.keys);
  console.log(`[Quotes] Indexed ${built.list.length} KJV verses for quote matching`);
  if (await background.run(cache.fingerprint(['KJV'])) !== print) return;
  const names = [...new Set(built.list.map(v => v.book))], number = new Map(names.map((n, i) => [n, i]));
  const at = new Uint16Array(built.list.length * 3);
  built.list.forEach((v, i) => { at[i * 3] = number.get(v.book); at[i * 3 + 1] = v.chapter; at[i * 3 + 2] = v.verse; });
  await cache.save('quotes', print, [Buffer.from(built.keys.buffer, built.keys.byteOffset, built.keys.byteLength), Buffer.from(at.buffer), Buffer.from(JSON.stringify(names))]);
}
function use(list, keys) { verses = list; index = { keys }; remembered.clear(); }
const isReady = () => Boolean(index);
function dropIndex() { verses = null; index = null; building = null; remembered.clear(); }

// Builds the index in the background at startup so the first sermon
// sentence doesn't pay for it
function warmUp() { ready().catch(err => console.error('[Quotes] Index failed:', err.message)); }

// Returns the best matching verse(s): [{ book, chapter, verse, hits, strong }]
// Empty when nothing is quoted, or when the index is not ready yet (isReady).
// Two equally good matches (parallel passages) are both returned and neither
// is marked strong.
function match(text) {
  if (!index || !verses.length) return [];
  const known = remembered.get(text);
  if (known) return known.map(m => ({ ...m }));
  const counts = new Map();
  for (const p of phraseNumbers(words(text))) {
    for (const id of versesWith(p)) counts.set(id, (counts.get(id) || 0) + 1);
  }
  const found = best(counts).map(({ id, ...hit }) => ({ ...verses[id], ...hit }));
  if (remembered.size > 200) remembered.clear();
  remembered.set(text, found);
  return found.map(m => ({ ...m }));
}
function best(counts) {
  const ranked = [...counts.entries()]
    .filter(([, hits]) => hits >= WEAK_HITS)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);
  if (!ranked.length) return [];
  const top = ranked[0][1];
  const tied = ranked.filter(([, hits]) => hits === top).length > 1;
  return ranked
    .filter(([, hits]) => hits >= top - 1)
    .slice(0, 2)
    .map(([id, hits]) => ({ id, hits, strong: !tied && hits === top && hits >= STRONG_HITS }));
}

// The same test on a few verses at hand: [{ book, chapter, verse, text }].
// distinctive(phrase's words, holds): whether so few verses of the whole Bible
// have the phrase that it says anything; holds(text) looks for it in one.
function matchAmong(text, list, distinctive = () => true) {
  const all = words(text), said = new Map();
  for (let i = 0; i + SHINGLE <= all.length; i++) { const four = all.slice(i, i + SHINGLE); for (const p of phraseNumbers(four)) said.set(p, four); }
  const holders = new Map();
  list.forEach((v, id) => { for (const p of phraseNumbers(words(v.text))) if (said.has(p)) { if (holders.has(p)) holders.get(p).push(id); else holders.set(p, [id]); } });
  const counts = new Map();
  for (const [p, ids] of holders) {
    if (ids.length > COMMON_LIMIT || !distinctive(said.get(p), t => phraseNumbers(words(t)).has(p))) continue;
    for (const id of ids) counts.set(id, (counts.get(id) || 0) + 1);
  }
  return best(counts).map(({ id, ...hit }) => ({ book: list[id].book, chapter: list[id].chapter, verse: list[id].verse, ...hit }));
}

module.exports = {
  COMMON_LIMIT, match, matchAmong, matchIndexed, matchInTranslation, containsPhrase, asResult, invalidateTranslation, invalidateAllTranslations, warmUp, warmUpTranslation,
  ready, isReady, readyTranslation, translationReady, words, exactWords, MODERN, stem,
  _reset: () => { invalidateAllTranslations(); phraseSource = null; phraseEngine = null; }
};
