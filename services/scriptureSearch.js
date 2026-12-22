// The operator's search box: a passage found from however it was typed.
//
//   "john 9 v 4" .................. the reference
//   "works of him that sent me" ... words of a verse, exact in the edition in use
//   "I must work the works of him who sent me" ... nearly the words, or another edition's
//   "god loved the world so much he gave his son" . what a verse says
//   "all things work togther for good" ............ misspelt
//   "feeding of the five thousand" ................ an event: its whole passage
//
// Each source proposes passages; every proposal is then compared with what was
// typed in one way, so one score (0-100) ranks them all. Several verses typed
// in one go come back as a range. Offline and from memory: nothing here reads
// through the Bible for a search, only the handful of verses being compared
// (until the indexes are ready, just after a first start: see bibleScan.js).
const { getDb, getBookNum, localVerse, hasLocalText } = require('./bibleDb');
const { validateReference } = require('./validation');
const parser = require('./parser');
const quotes = require('./quoteMatch');
const finder = require('./verseFinder');
const stories = require('./stories');
const bible = require('./bibleScan');

const SURE = 75;       // this well explained, and clearly ahead: the passage meant
const POSSIBLE = 42;   // less than this is not offered at all
const NEAR = 30;       // nor is anything this far behind the best
const LEAD = 7;        // points ahead of the next passage to call it clear
const RANGE_MAX = 6;   // verses joined into one passage

// Resolves when every index a search uses is there. Searching does not wait for it.
const ready = translation => Promise.all([quotes.ready(), finder.ready(), quotes.readyTranslation(translation)]);

// What each typed word is worth, and which Bible words may stand for it
function reading(q, words) {
  const said = quotes.words(q);
  const content = [...new Set(finder.contentWords(q))].map(word => {
    const near = new Map(words.variants(word));
    // a word no verse uses still counts against every verse
    const weight = near.has(word) ? words.weight(word) : Math.max(5, ...[...near].map(([w, k]) => words.weight(w) * k));
    return { word, near, weight };
  });
  return { said, content, total: content.reduce((n, c) => n + c.weight, 0) };
}

// Longest run of typed words found in the same order, gaps allowed
function inOrder(a, b) {
  let prev = new Uint16Array(b.length + 1);
  for (const w of a) {
    const cur = new Uint16Array(b.length + 1);
    for (let j = 1; j <= b.length; j++) cur[j] = w === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    prev = cur;
  }
  return prev[b.length];
}

// How well one wording explains what was typed: 0-100, and which words it explains
function compare(typed, text) {
  const tw = quotes.words(text), have = new Set(tw), found = new Map();
  for (const c of typed.content) {
    let best = 0;
    for (const [w, k] of c.near) if (k > best && have.has(w)) best = k;
    // a near spelling is most likely a slip of the keys: nearly full credit.
    // But a short word that is itself in the Bible was meant: "sow" is not "son".
    if (best) found.set(c.word, best === 1 ? 1 : c.word.length <= 3 && c.near.has(c.word) ? 0.4 : best > 0.5 ? 0.9 : 0.6);
  }
  if (!found.size) return { score: 0, found };
  const covered = typed.content.reduce((n, c) => n + c.weight * (found.get(c.word) || 0), 0) / (typed.total || 1);
  const order = inOrder(typed.said, tw) / typed.said.length;
  return { score: 100 * (0.7 * covered + 0.3 * order), covered, order, found };
}

// Every wording worth comparing: the edition in use, the KJV, a modern one
function wordings(translation) {
  return [...new Set([translation, 'KJV', 'BSB', 'WEB'])].filter(hasLocalText).slice(0, 3);
}

function chapterTexts(editions) {
  const kept = new Map();
  return (bookNum, chapter) => {
    const key = bookNum + '|' + chapter;
    if (!kept.has(key)) {
      const rows = editions.map(code => new Map(getDb().prepare(`SELECT verse, text FROM verses
        WHERE translation = ? AND book_num = ? AND chapter = ? AND COALESCE(substr(source, 1, 3), '') != 'ai_'`)
        .all(code, bookNum, chapter).map(r => [r.verse, r.text])));
      kept.set(key, rows);
    }
    return kept.get(key);
  };
}

// The best score any one edition gives verses from-to
function scoreRange(typed, texts, bookNum, chapter, from, to) {
  let best = { score: 0, found: new Map() };
  for (const edition of texts(bookNum, chapter)) {
    const parts = [];
    for (let v = from; v <= to; v++) if (edition.has(v)) parts.push(edition.get(v));
    if (!parts.length) continue;
    const c = compare(typed, parts.join(' '));
    if (c.score > best.score) best = c;
  }
  return best;
}

// A long quotation runs over several verses: take in a neighbour while it
// explains a good share of what was typed that is still unexplained
function widen(typed, texts, v) {
  let from = v.verse, to = v.verse, best = scoreRange(typed, texts, v.bookNum, v.chapter, from, to);
  if (typed.content.length >= 6) {
    while (to - from + 1 < RANGE_MAX) {
      const wider = [[from - 1, to], [from, to + 1]].filter(([a]) => a >= 1)
        .map(([a, b]) => ({ a, b, c: scoreRange(typed, texts, v.bookNum, v.chapter, a, b) }))
        .sort((x, y) => y.c.score - x.c.score)[0];
      if (!wider || wider.c.score < best.score + 8 || wider.c.found.size < best.found.size + 2) break;
      ({ a: from, b: to } = wider); best = wider.c;
    }
  }
  return { ...v, verse: from, verseEnd: to, ...best };
}

// The part of the passage that matched, for the operator to recognise it by
function excerpt(text, found) {
  const parts = String(text).split(/\s+/);
  const hit = parts.map(p => quotes.words(p).some(w => found.has(w)));
  const first = Math.max(0, hit.indexOf(true) - 3), last = Math.min(parts.length, hit.lastIndexOf(true) + 4);
  let out = parts.slice(first, Math.max(last, first + 1)).join(' ');
  if (out.length > 160) out = out.slice(0, 157).replace(/\s+\S*$/, '') + '…';
  return (first > 0 ? '…' : '') + out + (last < parts.length && !out.endsWith('…') ? '…' : '');
}

const name = r => r.reference || `${r.book} ${r.chapter}:${r.verse}` + (r.verseEnd > r.verse ? `-${r.verseEnd}` : '');

// Wording to show: the edition in use when it is on this computer, otherwise
// the KJV, always labelled as what it is
function withText(r, translation, found) {
  for (const code of new Set([translation, 'KJV'])) {
    const parts = [];
    let from = r.verse, to = r.verse;
    for (let v = r.verse; v <= (r.verseEnd || r.verse); v++) {
      const row = localVerse(r.book, r.chapter, v, code);
      if (!row) { parts.length = 0; break; }
      if (parts.some(p => p.reference === row.reference)) continue;   // one stored block for several verses
      parts.push(row); from = Math.min(from, row.verse); to = Math.max(to, row.verseEnd || row.verse);
    }
    if (!parts.length) continue;
    const text = parts.map(p => p.text).join(' ');
    return { ...r, verse: from, verseEnd: to, reference: undefined, text, translation: code, excerpt: excerpt(text, found) };
  }
  return null;
}

// signal: given up on by whoever asked. partial in the answer: the indexes were
// not ready, so misspelt words were not guessed at; worth asking again.
async function search(q, translation = 'KJV', limit = 5, { signal } = {}) {
  const out = [], seen = new Set();
  let partial = false;
  const add = (r, how, score, sure, extra) => {
    const key = name(r);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ reference: key, book: r.book, chapter: r.chapter, verse: r.verse,
      ...(r.verseEnd > r.verse ? { verseEnd: r.verseEnd } : {}),
      text: r.text, excerpt: r.excerpt || r.text, translation: r.translation, how, score: Math.round(score), sure, ...extra });
  };
  const answer = () => {
    const results = out.slice(0, limit), [a] = results;
    return { results, best: a && a.sure ? a.reference : null, matchedTranslation: translation, ...(partial ? { partial } : {}) };
  };

  // A reference, however it was written ("john chapter 9 verse 4")
  const cited = parser.parse(q, translation);
  if (cited && cited.book && cited.chapter && cited.verse) {
    const v = validateReference(cited.book, cited.chapter, cited.verse);
    const r = v.valid && withText({ book: v.normalised || cited.book, chapter: cited.chapter, verse: cited.verse, verseEnd: cited.verseEnd || cited.verse }, translation, new Map());
    if (r) { add(r, 'reference', 100, true); return answer(); }
  }

  const events = stories.search(q);

  // The very words, in the edition the operator is using, before anything else
  let words, exact = quotes.matchIndexed(q, translation, limit);
  if (!exact) {
    quotes.warmUpTranslation(translation);   // for the next search
    if (translation === 'KJV') { words = await bible.reader(q, { signal, needle: quotes.exactWords(q), limit }); exact = words.exact; }
    if (!exact) exact = await quotes.matchInTranslation(q, translation, limit, { signal });
  }
  for (const r of exact) add({ ...r, excerpt: excerpt(r.text, new Map(quotes.words(q).map(w => [w, 1]))) }, 'exact-selected', 100, exact.length === 1);
  const telling = finder.contentWords(q).length;
  if (exact.length && (telling >= 3 || !events.length || events[0].score < 90)) return answer();

  if (!words) words = await bible.reader(q, { signal });
  partial = words.partial;
  const typed = reading(q, words), texts = chapterTexts(wordings(translation));
  const proposed = new Map();
  const propose = v => proposed.set(v.book + '|' + v.chapter + '|' + v.verse, { book: v.book, bookNum: v.bookNum || getBookNum(v.book), chapter: v.chapter, verse: v.verse });
  const quoted = words.match(q);
  quoted.forEach(propose);
  // with few telling words many verses look alike: compare more of them
  words.find(q, typed.content.length <= 3 ? 120 : 30).forEach(propose);

  // Compared one by one, then the most promising with their neighbours
  const scored = [...proposed.values()]
    .map(v => ({ ...v, ...scoreRange(typed, texts, v.bookNum, v.chapter, v.verse, v.verse) }))
    .sort((a, b) => b.score - a.score).slice(0, 8)
    .map(v => widen(typed, texts, v))
    .sort((a, b) => b.score - a.score || (a.verseEnd - a.verse) - (b.verseEnd - b.verse));
  const passages = [];
  for (const v of scored) {
    // one word in common says nothing unless it is all that was typed
    if (v.score < POSSIBLE || (v.found.size < 2 && v.found.size < typed.content.length)) continue;
    // nor does a pair of words that only holds up by guessing at the spelling
    if (v.score < SURE && [...v.found.values()].filter(k => k === 1).length < 2) continue;
    if (passages.some(p => p.book === v.book && p.chapter === v.chapter && v.verse <= p.verseEnd && v.verseEnd >= p.verse)) continue;
    passages.push(v);
  }
  // An event described by name is meant as an event: ahead of single verses
  // that happen to share its words, unless a verse was quoted
  const top = passages[0];
  const quotedVerse = top && (quoted.some(k => k.strong) || (typed.said.length >= 7 && top.covered >= 0.85 && top.order >= 0.85));
  const eventScore = s => !top ? s.score : quotedVerse ? Math.min(s.score, top.score - LEAD - 1)
    : s === events[0] ? Math.max(s.score, Math.min(98, top.score)) : s.score;
  const list = [
    ...events.map(s => ({ s, score: eventScore(s) })),
    ...passages.map(v => ({ v, score: !quotedVerse && events.length ? Math.min(v.score, eventScore(events[0]) - LEAD) : v.score })),
  ].sort((a, b) => b.score - a.score).filter((x, i, all) => x.score >= POSSIBLE && x.score >= all[0].score - NEAR);
  // everything the next one accounts for, and more
  const explainsMore = (a, b) => a.v && b.v && a.v.found.size > b.v.found.size && [...b.v.found.keys()].every(w => a.v.found.has(w));
  list.forEach((x, i) => {
    const next = list[i + 1];
    const sure = i === 0 && !exact.length && x.score >= SURE && (!next || x.score - next.score >= LEAD || explainsMore(x, next)) &&
      (Boolean(x.s) || x.v.found.size >= 3 || typed.content.length === x.v.found.size);
    if (x.s) {
      const s = x.s;
      add({ reference: stories.display(s), book: s.book, chapter: s.chapter, verse: s.verse, text: s.title, translation }, 'story', x.score, sure,
        { story: storyCard(s) });
    } else {
      const r = withText(x.v, translation, x.v.found);
      if (r) add(r, quoted.some(k => k.book === r.book && k.chapter === r.chapter && k.verse >= r.verse && k.verse <= r.verseEnd) ? 'quote' : 'words', x.score, sure);
    }
  });
  return answer();
}

// A story as the operator's queue knows it
function storyCard(s) {
  return { title: s.title, reference: stories.display(s), book: s.book, chapter: s.chapter, verse: s.verse,
    endChapter: s.endChapter, endVerse: s.endVerse, ...(s.parallels.length ? { parallels: s.parallels } : {}) };
}

module.exports = { search, ready, storyCard };
