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
const { performance } = require('node:perf_hooks');

// Building a search index takes seconds on a small laptop. Node answers one
// thing at a time, so a build done in one go freezes the whole service: no
// Next, no push, no caption. Every index here is therefore built by a
// generator, a slice at a time: in the background with the server answering in
// between, or straight through when something needs the result this instant.
const SLICE_MS = 12;
function inBackground(steps) {
  return new Promise((resolve, reject) => {
    const slice = () => {
      try {
        const until = performance.now() + SLICE_MS;
        do { if (steps.next().done) return resolve(); } while (performance.now() < until);
      } catch (err) { return reject(err); }
      setImmediate(slice);
    };
    setImmediate(slice);
  });
}

const SHINGLE = 4;
const COMMON_LIMIT = 25;   // phrase in more verses than this = too common to count
const STRONG_HITS = 5;     // ≈ 8 consecutive words quoted: confident enough to show
const WEAK_HITS = 4;       // ≈ 7 words: suggest, operator decides

let verses = null;  // [{ book, chapter, verse }]
let index = null;   // { keys: Float64Array } sorted phrase number * 65536 + verse id
let building = null; // { steps, done } while the index is being built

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
const EXACT_CACHE_LIMIT = 3;
const exactIndexes = new Map(); // translation -> [{ book, chapter, verse, verseEnd, text, words }]

function exactWords(text) {
  return String(text).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean);
}

function editionCode(translation) {
  return String(translation || 'KJV').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || 'KJV';
}

function exactIndex(translation) {
  const code = editionCode(translation);
  if (exactIndexes.has(code)) {
    const cached = exactIndexes.get(code);
    exactIndexes.delete(code);
    exactIndexes.set(code, cached); // LRU: keep the most recently selected editions
    return cached;
  }
  const rows = getDb().prepare(`SELECT book, chapter, verse,
      COALESCE(NULLIF(verse_end, 0), verse) AS verse_end, text
    FROM verses
    WHERE translation = ?
      AND COALESCE(substr(source, 1, 3), '') != 'ai_'
      AND length(trim(text)) > 0
    ORDER BY book_num, chapter, verse`).all(code);
  const built = rows.map(row => ({
    book: row.book, chapter: row.chapter, verse: Number(row.verse),
    verseEnd: Number(row.verse_end || row.verse), text: row.text,
    words: exactWords(row.text),
  }));
  exactIndexes.set(code, built);
  while (exactIndexes.size > EXACT_CACHE_LIMIT) exactIndexes.delete(exactIndexes.keys().next().value);
  return built;
}

function containsSequence(haystack, needle) {
  if (needle.length > haystack.length) return false;
  outer: for (let i = 0; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (haystack[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
}

// Exact manual search uses an FTS5 index of the selected edition. It lives in
// a private temporary database of its own, never in bible.db: building it
// neither edits nor migrates the user's Bible, and it does not disturb the
// change counter the caches rely on (bibleDb.dbStamp). Only the active edition
// is indexed, and at most three are retained, each in a database of its own:
// letting one go is closing it, where deleting its 31,000 rows from a shared
// one held up every other request. The older JS matcher remains a
// compatibility fallback for SQLite builds without FTS5.
let exactFtsSource = null;      // the bible.db connection the index was read from
let exactFtsAvailable = null;
const exactFtsTranslations = new Map();   // code -> its database, when complete
const exactFtsBuilding = new Map();       // code -> { db, steps, done }

const closeFts = db => { try { db.close(); } catch (e) {} };

function dropExactFts(available) {
  exactFtsAvailable = available;
  const open = [...exactFtsTranslations.values(), ...[...exactFtsBuilding.values()].map(job => job.db)];
  exactFtsTranslations.clear();
  exactFtsBuilding.clear();
  open.forEach(closeFts);
}

function openExactFts() {
  const db = sqlite.open('');   // '' = private, on disk only if it outgrows its cache, gone when closed
  try {
    db.exec(`CREATE VIRTUAL TABLE exact_verses USING fts5(
      book UNINDEXED, book_num UNINDEXED,
      chapter UNINDEXED, verse UNINDEXED, verse_end UNINDEXED,
      text, original_text UNINDEXED,
      tokenize = 'unicode61 remove_diacritics 2'
    )`);
    return db;
  } catch (err) { closeFts(db); throw err; }
}

function prepareExactFts(db) {
  if (exactFtsSource !== db) {
    dropExactFts(null);
    exactFtsSource = db;
    exactIndexes.clear();
  }
  if (exactFtsAvailable !== null) return exactFtsAvailable;
  try {
    closeFts(openExactFts());
    exactFtsAvailable = true;
  } catch (err) {
    dropExactFts(false);
    console.warn('[Quotes] SQLite FTS5 unavailable; using the compatibility phrase matcher:', err.message);
  }
  return exactFtsAvailable;
}

const FTS_BATCH = 250;
function* exactFtsSteps(db, code, fts) {
  const put = fts.prepare(`INSERT INTO exact_verses
    (book, book_num, chapter, verse, verse_end, text, original_text) VALUES (?, ?, ?, ?, ?, ?, ?)`);
  const books = db.prepare('SELECT DISTINCT book_num FROM verses WHERE translation = ? ORDER BY book_num').all(code);
  yield;
  for (const { book_num } of books) {
    const rows = db.prepare(`SELECT book, book_num, chapter, verse,
        COALESCE(NULLIF(verse_end, 0), verse) AS verse_end, text
      FROM verses
      WHERE translation = ? AND book_num = ?
        AND COALESCE(substr(source, 1, 3), '') != 'ai_'
        AND length(trim(text)) > 0
      ORDER BY chapter, verse`).all(code, book_num);
    for (let i = 0; i < rows.length; i += FTS_BATCH) {
      if ((exactFtsBuilding.get(code) || {}).db !== fts) return;   // dropped meanwhile (restore, engine without FTS5)
      fts.exec('BEGIN');
      try {
        // Normalise apostrophes the same way as exactWords(); unicode61 handles
        // punctuation, case and accents.
        for (const r of rows.slice(i, i + FTS_BATCH)) {
          put.run(r.book, r.book_num, r.chapter, r.verse, r.verse_end, r.text.replace(/['’]/g, ''), r.text);
        }
        fts.exec('COMMIT');
      } catch (err) { try { fts.exec('ROLLBACK'); } catch (e) {} throw err; }
      yield;
    }
  }
}

function finishExactFts(code, job) {
  if (exactFtsBuilding.get(code) !== job) return;   // superseded by an import or a restore
  exactFtsBuilding.delete(code);
  exactFtsTranslations.set(code, job.db);
  while (exactFtsTranslations.size > EXACT_CACHE_LIMIT) {
    const oldest = exactFtsTranslations.keys().next().value;
    closeFts(exactFtsTranslations.get(oldest));
    exactFtsTranslations.delete(oldest);
  }
}
function exactFtsFailed(err) {
  dropExactFts(false);
  console.warn('[Quotes] Could not build the FTS5 phrase index; using the compatibility matcher:', err.message);
}

function exactFtsReady(code) {
  if (!exactFtsTranslations.has(code)) return false;
  const fts = exactFtsTranslations.get(code);
  exactFtsTranslations.delete(code);
  exactFtsTranslations.set(code, fts);   // most recently used last
  return true;
}

function startExactFts(db, code) {
  let job = exactFtsBuilding.get(code);
  if (!job) {
    const fts = openExactFts();
    job = { db: fts, steps: exactFtsSteps(db, code, fts), done: null };
    exactFtsBuilding.set(code, job);
  }
  return job;
}

// Straight through, for callers that need the answer now
function indexExactTranslation(db, code) {
  if (!prepareExactFts(db)) return false;
  if (exactFtsReady(code)) return true;
  try {
    const job = startExactFts(db, code);
    while (!job.steps.next().done);
    finishExactFts(code, job);
    return exactFtsReady(code);
  } catch (err) { exactFtsFailed(err); return false; }
}

// In the background; resolves when the edition can be searched
async function readyTranslation(translation) {
  const code = editionCode(translation);
  const db = getDb();
  if (!prepareExactFts(db) || exactFtsReady(code)) return;
  let job;
  try { job = startExactFts(db, code); } catch (err) { return exactFtsFailed(err); }
  if (!job.done) {
    job.done = inBackground(job.steps).then(() => finishExactFts(code, job), err => {
      if (exactFtsBuilding.get(code) === job) exactFtsFailed(err);
    });
  }
  return job.done;
}

function matchWithExactFts(needle, code, limit) {
  const db = getDb();
  if (!indexExactTranslation(db, code)) return null;
  try {
    const phrase = '"' + needle.join(' ') + '"';
    const rows = exactFtsTranslations.get(code).prepare(`SELECT book, chapter, verse, verse_end, original_text
      FROM exact_verses
      WHERE exact_verses MATCH ?
      ORDER BY CAST(book_num AS INTEGER), CAST(chapter AS INTEGER), CAST(verse AS INTEGER)
      LIMIT ?`).all(phrase, limit);
    return rows.map(row => {
      const result = {
        book: row.book, chapter: row.chapter, verse: Number(row.verse),
        verseEnd: Number(row.verse_end || row.verse), text: row.original_text,
        translation: code,
      };
      result.reference = result.book + ' ' + result.chapter + ':' + result.verse +
        (result.verseEnd > result.verse ? '-' + result.verseEnd : '');
      return result;
    });
  } catch (err) {
    // A malformed MATCH expression should not silently return a wrong verse.
    // Fall back to the established contiguous word-sequence implementation.
    dropExactFts(false);
    console.warn('[Quotes] FTS5 phrase query failed; using the compatibility matcher:', err.message);
    return null;
  }
}

// Exact contiguous phrase search in one installed edition. This returns only
// real stored wording (never ai_* rows). More than one exact hit stays
// ambiguous; the caller must not silently choose one.
// Prebuild the exact-search index for the edition the operator has selected.
// The work is scheduled off the request path so choosing an edition or opening
// the Operator stays responsive; the first phrase search no longer pays the
// full 31k-verse FTS import cost.
function warmUpTranslation(translation) {
  readyTranslation(translation).catch(error => console.warn('[Quotes] Could not prewarm the phrase index:', error.message));
}

function matchInTranslation(text, translation = 'KJV', limit = 5) {
  const needle = exactWords(text);
  if (needle.length < 2) return [];
  const code = editionCode(translation);
  const max = Math.max(1, Math.min(10, Number(limit) || 5));
  const indexed = matchWithExactFts(needle, code, max);
  if (indexed !== null) return indexed;
  const matches = [];
  for (const row of exactIndex(code)) {
    if (!containsSequence(row.words, needle)) continue;
    const { words: _words, ...result } = row;
    result.translation = code;
    result.reference = result.book + ' ' + result.chapter + ':' + result.verse +
      (result.verseEnd > result.verse ? '-' + result.verseEnd : '');
    matches.push(result);
    if (matches.length >= max) break;
  }
  return matches;
}

function invalidateTranslation(translation) {
  const code = String(translation || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
  if (!code) return;
  exactIndexes.delete(code);
  const open = [exactFtsTranslations.get(code), (exactFtsBuilding.get(code) || {}).db].filter(Boolean);
  exactFtsTranslations.delete(code);
  exactFtsBuilding.delete(code);
  open.forEach(closeFts);
  if (code === 'KJV') dropIndex();
  require('./verseFinder').invalidate(code);
}

function invalidateAllTranslations() {
  exactIndexes.clear();
  dropExactFts(exactFtsAvailable === false ? false : null);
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
function* buildSteps(job) {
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
  if (building !== job) return;   // the text was replaced while this was being read
  verses = list;
  index = { keys: from };
  console.log(`[Quotes] Indexed ${list.length} KJV verses for quote matching`);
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

function startBuild() {
  if (!building) { building = { done: null }; building.steps = buildSteps(building); }
  return building;
}
function build() {
  const job = startBuild();
  while (!job.steps.next().done);
  if (building === job) building = null;
}
// Resolves once quotes can be matched, building in the background if need be
function ready() {
  if (index) return Promise.resolve();
  const job = startBuild();
  if (!job.done) job.done = inBackground(job.steps).finally(() => { if (building === job) building = null; });
  return job.done;
}
function dropIndex() { verses = null; index = null; building = null; }

// Builds the index in the background at startup so the first sermon
// sentence doesn't pay for it
function warmUp() { ready().catch(err => console.error('[Quotes] Index failed:', err.message)); }

// Returns the best matching verse(s): [{ book, chapter, verse, hits, strong }]
// Empty when nothing is quoted. Two equally good matches (parallel passages)
// are both returned and neither is marked strong.
function matchReady(text) {
  // Live detection must never synchronously build a multi-second index.
  // warmUp() is already running at server start; the next speech update will
  // be checked as soon as that background build publishes the index.
  if (!index || !verses || !verses.length) return [];
  return matchIndexed(text);
}
function match(text) {
  if (!index) build();
  if (!verses.length) return [];
  return matchIndexed(text);
}
function matchIndexed(text) {
  if (!index || !verses || !verses.length) return [];
  const counts = new Map();
  for (const p of phraseNumbers(words(text))) {
    for (const id of versesWith(p)) counts.set(id, (counts.get(id) || 0) + 1);
  }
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
    .map(([id, hits]) => ({ ...verses[id], hits, strong: !tied && hits === top && hits >= STRONG_HITS }));
}

module.exports = {
  match, matchReady, isReady: () => Boolean(index && verses && verses.length), matchInTranslation, invalidateTranslation, invalidateAllTranslations, warmUp, warmUpTranslation,
  ready, readyTranslation, inBackground, words, exactWords,
  _reset: () => {
    invalidateAllTranslations();
    exactFtsSource = null;
    exactFtsAvailable = null;
  }
};
