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

const SHINGLE = 4;
const COMMON_LIMIT = 25;   // phrase in more verses than this = too common to count
const STRONG_HITS = 5;     // ≈ 8 consecutive words quoted: confident enough to show
const WEAK_HITS = 4;       // ≈ 7 words: suggest, operator decides

let verses = null;  // [{ book, chapter, verse }]
let index = null;   // phrase -> array of verse ids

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
    .map(w => stem(MODERN[w] || w));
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

function exactIndex(translation) {
  const code = String(translation || 'KJV').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || 'KJV';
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

// Exact manual search uses a temporary FTS5 index for the selected edition.
// It is deliberately separate from the user's Bible database: creating it
// never edits or migrates bible.db. Only the active edition is indexed, and
// at most three edition indexes are retained. The older JS matcher remains a
// compatibility fallback for SQLite builds without FTS5.
let exactFtsDb = null;
let exactFtsAvailable = null;
const exactFtsTranslations = new Map();

function prepareExactFts(db) {
  if (exactFtsDb !== db) {
    exactFtsDb = db;
    exactFtsAvailable = null;
    exactFtsTranslations.clear();
    exactIndexes.clear();
  }
  if (exactFtsAvailable === false) return false;
  if (exactFtsAvailable === true) return true;
  try {
    db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS temp.diverse_exact_verses USING fts5(
      translation UNINDEXED, book UNINDEXED, book_num UNINDEXED,
      chapter UNINDEXED, verse UNINDEXED, verse_end UNINDEXED,
      text, original_text UNINDEXED,
      tokenize = 'unicode61 remove_diacritics 2'
    )`);
    exactFtsAvailable = true;
    return true;
  } catch (err) {
    exactFtsAvailable = false;
    console.warn('[Quotes] SQLite FTS5 unavailable; using the compatibility phrase matcher:', err.message);
    return false;
  }
}

function indexExactTranslation(db, code) {
  if (!prepareExactFts(db)) return false;
  if (exactFtsTranslations.has(code)) {
    const cached = exactFtsTranslations.get(code);
    exactFtsTranslations.delete(code);
    exactFtsTranslations.set(code, cached);
    return true;
  }
  try {
    // Normalise apostrophes the same way as exactWords(); unicode61 handles
    // punctuation, case and accents. Metadata columns are unindexed.
    db.prepare(`INSERT INTO temp.diverse_exact_verses
        (translation, book, book_num, chapter, verse, verse_end, text, original_text)
      SELECT translation, book, book_num, chapter, verse,
        COALESCE(NULLIF(verse_end, 0), verse),
        replace(replace(text, char(39), ''), char(8217), ''), text
      FROM verses
      WHERE translation = ?
        AND COALESCE(substr(source, 1, 3), '') != 'ai_'
        AND length(trim(text)) > 0
      ORDER BY book_num, chapter, verse`).run(code);
    exactFtsTranslations.set(code, true);
    while (exactFtsTranslations.size > EXACT_CACHE_LIMIT) {
      const oldest = exactFtsTranslations.keys().next().value;
      exactFtsTranslations.delete(oldest);
      db.prepare('DELETE FROM temp.diverse_exact_verses WHERE translation = ?').run(oldest);
    }
    return true;
  } catch (err) {
    exactFtsAvailable = false;
    exactFtsTranslations.clear();
    try { db.exec('DROP TABLE IF EXISTS temp.diverse_exact_verses'); } catch (e) {}
    console.warn('[Quotes] Could not build the FTS5 phrase index; using the compatibility matcher:', err.message);
    return false;
  }
}

function matchWithExactFts(needle, code, limit) {
  const db = getDb();
  if (!indexExactTranslation(db, code)) return null;
  try {
    const phrase = '"' + needle.join(' ') + '"';
    const rows = db.prepare(`SELECT book, chapter, verse, verse_end, original_text
      FROM temp.diverse_exact_verses
      WHERE diverse_exact_verses MATCH ? AND translation = ?
      ORDER BY CAST(book_num AS INTEGER), CAST(chapter AS INTEGER), CAST(verse AS INTEGER)
      LIMIT ?`).all(phrase, code, limit);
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
    exactFtsAvailable = false;
    exactFtsTranslations.clear();
    try { db.exec('DROP TABLE IF EXISTS temp.diverse_exact_verses'); } catch (e) {}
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
  const code = String(translation || 'KJV').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || 'KJV';
  setImmediate(() => {
    try {
      const db = getDb();
      if (!indexExactTranslation(db, code)) exactIndex(code);
    } catch (error) {
      console.warn('[Quotes] Could not prewarm ' + code + ' phrase index:', error.message);
    }
  });
}

function matchInTranslation(text, translation = 'KJV', limit = 5) {
  const needle = exactWords(text);
  if (needle.length < 2) return [];
  const code = String(translation || 'KJV').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || 'KJV';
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
  exactFtsTranslations.delete(code);
  if (exactFtsDb && exactFtsAvailable === true) {
    try { exactFtsDb.prepare('DELETE FROM temp.diverse_exact_verses WHERE translation = ?').run(code); } catch (e) {}
  }
}

function invalidateAllTranslations() {
  exactIndexes.clear();
  exactFtsTranslations.clear();
  if (exactFtsDb && exactFtsAvailable === true) {
    try { exactFtsDb.exec('DELETE FROM temp.diverse_exact_verses'); } catch (e) {}
  }
}

function phrases(ws) {
  const out = new Set();
  for (let i = 0; i + SHINGLE <= ws.length; i++) out.add(ws.slice(i, i + SHINGLE).join(' '));
  return out;
}

function build() {
  const rows = getDb().prepare(`SELECT book, chapter, verse, text FROM verses WHERE translation = 'KJV' ORDER BY book_num, chapter, verse`).all();
  verses = [];
  index = new Map();
  for (const r of rows) {
    const id = verses.length;
    verses.push({ book: r.book, chapter: r.chapter, verse: r.verse });
    for (const p of phrases(words(r.text))) {
      const list = index.get(p);
      if (list) list.push(id); else index.set(p, [id]);
    }
  }
  for (const [p, list] of index) if (list.length > COMMON_LIMIT) index.delete(p);
  console.log(`[Quotes] Indexed ${verses.length} KJV verses for quote matching`);
}

// Builds the index in the background at startup so the first sermon
// sentence doesn't pay for it
function warmUp() {
  setImmediate(() => { try { if (!index) build(); } catch (err) { console.error('[Quotes] Index failed:', err.message); } });
}

// Returns the best matching verse(s): [{ book, chapter, verse, hits, strong }]
// Empty when nothing is quoted. Two equally good matches (parallel passages)
// are both returned and neither is marked strong.
function match(text) {
  if (!index) build();
  if (!verses.length) return [];
  const counts = new Map();
  for (const p of phrases(words(text))) {
    const ids = index.get(p);
    if (!ids) continue;
    for (const id of ids) counts.set(id, (counts.get(id) || 0) + 1);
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
  match, matchInTranslation, invalidateTranslation, invalidateAllTranslations, warmUp, warmUpTranslation, words,
  _reset: () => {
    verses = null; index = null;
    invalidateAllTranslations();
    exactFtsDb = null;
    exactFtsAvailable = null;
  }
};
