// Finding verses by reading the Bible itself, for the moments when no index
// is ready: the very first start, just after an import or a restore, an
// edition chosen seconds ago. One pass takes a tenth of a second or so, a book
// at a time with everything else answered in between, against several seconds
// for building an index.
//
// It scores as the indexes do (services/verseFinder.js, quoteMatch.js), from
// the same words, with one thing missing: it does not guess at misspelt or
// misheard words. Answers from here are marked partial, so the Operator page
// can ask again once the indexes are there.
const { getDb } = require('./bibleDb');
const background = require('./background');
const quotes = require('./quoteMatch');
const finder = require('./verseFinder');

const USUAL_LENGTH = 11;   // telling words in an average verse
const CLOSE_LOOK = 80;     // verses compared word by word


const nameOf = bookNum => (getDb().prepare('SELECT book FROM bible_structure WHERE book_num = ? LIMIT 1').get(bookNum) || getDb().prepare("SELECT book FROM verses WHERE translation = 'KJV' AND book_num = ? LIMIT 1").get(bookNum) || {}).book;
const given = signal => Boolean(signal && signal.aborted);
const escaped = w => w.replace(/[^a-z0-9]/g, '');

// Every way the Bible writes these words: as they begin, or in older English
function written(stems) {
  const out = new Set(stems.map(escaped));
  for (const [old, now] of Object.entries(quotes.MODERN)) if (stems.includes(quotes.stem(now))) out.add(old);
  return '(?:' + [...out].filter(Boolean).join('|') + ")[a-z'’]*";
}
const spellings = stems => new RegExp('\\b' + written(stems), 'gi');
const inARow = stems => new RegExp('\\b' + stems.map(w => written([w])).join('[^a-z0-9]+') + '(?![a-z0-9])', 'gi');

// One book of one edition in a single piece, verses in order: far less work
// than a row for each. \x1e starts a verse, \x1f ends its number.
const BOOK = `SELECT group_concat(char(30) || chapter || ':' || verse || char(31) || text, '') AS text FROM
  (SELECT chapter, verse, text FROM verses WHERE translation = ? AND book_num = ? AND COALESCE(substr(source, 1, 3), '') != 'ai_' ORDER BY chapter, verse)`;
const VERSE = `SELECT book, chapter, verse, COALESCE(NULLIF(verse_end, 0), verse) AS verse_end, text FROM verses
  WHERE translation = ? AND book_num = ? AND chapter = ? AND verse = ? AND COALESCE(substr(source, 1, 3), '') != 'ai_' LIMIT 1`;

async function eachBook(code, signal, look) {
  await background.first(async () => {
    const read = getDb().prepare(BOOK);
    for (let book = 1; book <= 66 && !given(signal); book++) {
      const { text } = read.get(code, book);
      if (text && look(text, book) === false) return;
      await background.nextTurn();
    }
  });
}
// The verse a place in the book's text belongs to
function verseAt(text, index) {
  const start = text.lastIndexOf('\x1e', index), mark = text.indexOf('\x1f', start), end = text.indexOf('\x1e', start + 1);
  const [chapter, verse] = text.slice(start + 1, mark).split(':').map(Number);
  return { chapter, verse, from: mark + 1, end: end < 0 ? text.length : end };
}
// Adds to `out` the verses of this book with exactly these words in a row
function exactly(text, book, code, needle, quick, out, limit) {
  if (!quick(text)) return;
  let at = 0;
  while (at < text.length && out.length < limit) {
    const v = verseAt(text, at), words = text.slice(v.from, v.end);
    if (quick(words) && quotes.containsPhrase(words, needle)) out.push(quotes.asResult(getDb().prepare(VERSE).get(code, book, v.chapter, v.verse), code));
    at = v.end;
  }
}

// Reads the KJV once for all the telling words of a text; and, if asked, for
// some words exactly as they stand (exact: as phrase() below would find them)
async function over(text, { signal, needle, limit = 5 } = {}) {
  const stems = [...new Set(finder.contentWords(text))].slice(-60), wanted = new Set(stems);
  const hits = [], used = new Map(), exact = [], quick = needle && needle.length > 1 && looksLike(needle);
  const books = [];
  const stemOf = new Map();   // as written -> the word looked for, or null
  let total = 0;
  if (stems.length || quick) await eachBook('KJV', signal, (all, book) => {
    if (quick && exact.length < limit) exactly(all, book, 'KJV', needle, quick, exact, limit);
    if (!stems.length) return;
    books.push(all);
    for (let i = all.indexOf('\x1e'); i >= 0; i = all.indexOf('\x1e', i + 1)) total++;
    const pattern = spellings(stems);
    let v = null, end = -1;
    for (let m; (m = pattern.exec(all));) {
      let w = stemOf.get(m[0]);
      if (w === undefined) { w = finder.contentWords(m[0]).find(x => wanted.has(x)) || null; stemOf.set(m[0], w); }
      if (!w) continue;
      if (m.index >= end) { v = verseAt(all, m.index); end = v.end; hits.push(v = { bookNum: book, chapter: v.chapter, verse: v.verse, text: all.slice(v.from, v.end), has: new Set() }); }
      if (!v.has.has(w)) { v.has.add(w); used.set(w, (used.get(w) || 0) + 1); }
    }
  });
  const weight = w => used.has(w) ? finder.weigh(used.get(w), total) : 0;
  const ranked = said => hits
    .map(v => { let raw = 0, n = 0; for (const w of said) if (v.has.has(w)) { raw += weight(w); n++; } return { v, raw, n }; })
    .filter(x => x.n >= 2 || (x.n && said.length === 1))
    .sort((a, b) => b.raw - a.raw).slice(0, CLOSE_LOOK)
    .map(x => { x.v.book = x.v.book || nameOf(x.v.bookNum); return x; });
  // As in the index, a phrase that many verses have ("the name of the Lord")
  // says nothing about which is being quoted: counted in the whole Bible, until
  // it is known to be one of those
  const known = new Map();
  const distinctive = (four, holds) => {
    const key = four.join(' ');
    if (known.has(key)) return known.get(key);
    const pattern = inARow(four), telling = [...new Set(finder.contentWords(key))].filter(w => used.has(w));
    let found = 0;
    if (telling.length) {   // only verses with those words can have it, and they are at hand
      for (const v of hits) {
        pattern.lastIndex = 0;
        if (telling.every(w => v.has.has(w)) && pattern.test(v.text) && holds(v.text) && ++found > quotes.COMMON_LIMIT) break;
      }
    } else {
      for (const all of books) {
        pattern.lastIndex = 0;
        for (let end = -1, m; found <= quotes.COMMON_LIMIT && (m = pattern.exec(all));) {
          if (m.index < end) continue;
          const v = verseAt(all, m.index);
          end = v.end;
          if (holds(all.slice(v.from, v.end))) found++;
        }
      }
    }
    known.set(key, found <= quotes.COMMON_LIMIT);
    return known.get(key);
  };
  // Whatever is asked must be made of words from the text given to over()
  return {
    partial: true,
    ...(needle ? { exact } : {}),
    weight,
    variants: w => used.has(w) ? [[w, 1]] : [],
    find(part, limit = 5) {
      const said = [...new Set(finder.contentWords(part))].slice(-40), possible = said.reduce((n, w) => n + weight(w), 0);
      if (!possible) return [];
      return ranked(said).map(({ v, raw, n }) => {
        const len = new Set(finder.contentWords(v.text)).size || 1;
        return { book: v.book, bookNum: v.bookNum, chapter: v.chapter, verse: v.verse, len, words: n,
          score: Math.round(raw / (0.75 + 0.25 * len / USUAL_LENGTH) * 100) / 100, confidence: Math.round(Math.min(1, raw / possible) * 100) / 100 };
      }).sort((a, b) => b.score - a.score).slice(0, limit);
    },
    match: part => quotes.matchAmong(part, ranked([...new Set(finder.contentWords(part))]).map(x => x.v), distinctive),
  };
}

// The indexes where they are ready, the Bible itself where they are not
async function reader(text, opts) {
  if (quotes.isReady() && finder.isReady()) return indexed;
  const scan = await over(text, opts);
  // one may have become ready in the meantime
  return { ...scan, ...(finder.isReady() ? { find: finder.find, variants: finder.variants, weight: finder.weight } : {}), ...(quotes.isReady() ? { match: quotes.match } : {}) };
}
const indexed = { partial: false, match: quotes.match, find: finder.find, variants: finder.variants, weight: finder.weight };

// A quick test before a verse is taken apart and compared: the letters as
// typed, whatever stands between them. Accented text is always compared.
function looksLike(needle) {
  const letters = new RegExp(needle.map(w => w.split('').join("['’]?")).join('[^a-z0-9]+'), 'i');
  return text => letters.test(text) || /[^\x00-\x7f‘’“”—–…]/.test(text);
}

// Verses of one edition with these words one after another
async function phrase(needle, code, limit, { signal } = {}) {
  if (needle.length < 2) return [];
  // SQLite passes over every verse without the longest of the words; text with
  // anything but plain letters in it (accents, printed quotation marks) is
  // always compared here
  const word = [...needle].sort((a, b) => b.length - a.length)[0], quick = looksLike(needle), out = [];
  await background.first(async () => {
    const read = getDb().prepare(`SELECT book, chapter, verse, COALESCE(NULLIF(verse_end, 0), verse) AS verse_end, text FROM verses
      WHERE translation = ? AND book_num BETWEEN ? AND ? AND COALESCE(substr(source, 1, 3), '') != 'ai_'
        AND (replace(text, '''', '') LIKE ? OR length(CAST(text AS BLOB)) > length(text)) ORDER BY book_num, chapter, verse`);
    for (const [from, to] of PARTS) {
      if (given(signal)) return;
      for (const r of read.all(code, from, to, '%' + word + '%')) {
        if (quick(r.text) && quotes.containsPhrase(r.text, needle)) out.push(quotes.asResult(r, code));
        if (out.length === limit) return;
      }
      await background.nextTurn();
    }
  });
  return out;
}
const PARTS = [[1, 9], [10, 19], [20, 26], [27, 43], [44, 66]];   // about as much text in each

module.exports = { reader, over, phrase };
