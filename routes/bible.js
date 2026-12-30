const express = require('express');
const router = express.Router();
const { getPassage, listTranslations, localTranslations, getDb, getBookNum, hasLocalText } = require('../services/bibleDb');
const { validateReference, normaliseBook, closestBooks } = require('../services/validation');
const { step } = require('../services/navigation');
const latency = require('../services/latency');

// The complete text of a story, or of any longer passage, for the operator to
// review: one read of the stored edition, no AI and no remote APIs, so it is
// there at once. Text is returned only from the exact edition asked for.
//   ?title=<story>  or  ?book=&chapter=&verse=&endChapter=&endVerse=
const PASSAGE_VERSES = 200;
function askedPassage(query) {
  const whole = v => (/^\d{1,3}$/.test(String(v || '')) ? Number(v) : 0);
  const chapter = whole(query.chapter), verse = whole(query.verse);
  const endChapter = whole(query.endChapter) || chapter, endVerse = whole(query.endVerse);
  const v = validateReference(query.book, chapter, verse);
  if (!v.valid || !endVerse || endChapter < chapter || (endChapter === chapter && endVerse < verse)) return null;
  const last = getDb().prepare('SELECT max_verse FROM bible_structure WHERE book = ? AND chapter = ?').get(v.normalised || query.book, endChapter);
  if (!last) return null;
  const s = { book: v.normalised || query.book, chapter, verse, endChapter, endVerse: Math.min(endVerse, last.max_verse) };
  s.title = require('../services/stories').display(s);
  return s;
}
router.get('/story/passage', (req, res) => {
  const title = String(req.query.title || '').trim().slice(0, 160);
  const requested = String(req.query.translation || 'KJV').trim().toUpperCase();
  const translation = /^[A-Z0-9]{1,12}$/.test(requested) ? requested : 'KJV';
  const stories = require('../services/stories');
  const story = req.query.book ? askedPassage(req.query) : stories.STORIES.find(item => item.title === title);
  if (!story) return res.status(404).json({ error: req.query.book ? 'That passage does not exist.' : 'Story not found in the story index.' });

  const bookNum = getBookNum(story.book);
  if (!bookNum) return res.status(422).json({ error: 'Story book is not in the local Bible structure.' });
  const db = getDb();
  const installed = db.prepare(
    "SELECT COUNT(*) AS n FROM verses WHERE translation = ? AND book_num = ? AND COALESCE(substr(source, 1, 3), '') != 'ai_'"
  ).get(translation, bookNum).n;
  if (!installed) return res.status(404).json({
    error: translation + ' has no local text for ' + story.book + '. Preview is not substituted with another translation.'
  });

  const chapters = db.prepare(
    'SELECT chapter, max_verse FROM bible_structure WHERE book_num = ? AND chapter BETWEEN ? AND ? ORDER BY chapter'
  ).all(bookNum, story.chapter, story.endChapter);
  if (!chapters.length) return res.status(404).json({ error: 'Bible structure for this story is unavailable.' });

  let expectedVerses = 0;
  chapters.forEach(ch => {
    const first = ch.chapter === story.chapter ? story.verse : 1;
    const last = ch.chapter === story.endChapter ? story.endVerse : ch.max_verse;
    expectedVerses += Math.max(0, last - first + 1);
  });
  if (req.query.book && expectedVerses > PASSAGE_VERSES) return res.status(400).json({ error: `That is ${expectedVerses} verses. Ask for ${PASSAGE_VERSES} or fewer at a time.` });
  const rows = db.prepare(
    "SELECT book, chapter, verse, COALESCE(NULLIF(verse_end, 0), verse) AS verse_end, text " +
    "FROM verses WHERE translation = ? AND book_num = ? AND chapter BETWEEN ? AND ? " +
    "AND COALESCE(substr(source, 1, 3), '') != 'ai_' ORDER BY chapter, verse"
  ).all(translation, bookNum, story.chapter, story.endChapter);

  const superscript = n => String(n).split('').map(d => ({0:'⁰',1:'¹',2:'²',3:'³',4:'⁴',5:'⁵',6:'⁶',7:'⁷',8:'⁸',9:'⁹'}[d] || d)).join('');
  const covered = new Set();
  const blocks = [];
  rows.forEach(row => {
    const first = Math.max(row.verse, row.chapter === story.chapter ? story.verse : 1);
    const last = Math.min(row.verse_end, row.chapter === story.endChapter ? story.endVerse : (chapters.find(c => c.chapter === row.chapter) || {}).max_verse || row.verse_end);
    if (last < first) return;
    for (let v = first; v <= last; v++) covered.add(row.chapter + ':' + v);
    const marker = superscript(first) + (last > first ? '–' + superscript(last) : '');
    blocks.push((row.chapter === story.chapter ? '' : '') + marker + '\u2009' + row.text);
  });
  const complete = covered.size === expectedVerses && expectedVerses > 0;
  res.json({
    title: story.title,
    reference: stories.display(story),
    book: story.book,
    translation,
    text: blocks.join(' '),
    complete,
    expectedVerses,
    availableVerses: covered.size,
    missingVerses: Math.max(0, expectedVerses - covered.size),
    source: 'local'
  });
});

router.get('/verse', async (req, res) => {
  // manual=1: the operator searched by hand and reads the result before
  // pushing, so AI wording that couldn't be cross-checked is still shown, flagged
  const { book, chapter, verse, verseEnd, translation = 'KJV', manual } = req.query;

  if (!book || !chapter || !verse) {
    return res.status(400).json({ error: 'book, chapter, and verse are required' });
  }

  if (!/^\d+$/.test(chapter) || !/^\d+$/.test(verse) || (verseEnd && !/^\d+$/.test(verseEnd))) {
    return res.status(400).json({ error: 'chapter and verse must be whole numbers' });
  }

  const validation = validateReference(book, parseInt(chapter), parseInt(verse));
  if (!validation.valid) {
    // the closest real verses, so the operator can pick one instead of retyping
    const suggestions = validation.normalised ? require('../services/navigation').nearest(validation.normalised, parseInt(chapter), parseInt(verse))
      .map(n => ({ reference: `${n.book} ${n.chapter}:${n.verse}`, book: n.book, chapter: n.chapter, verse: n.verse, why: n.why })) : [];
    const books = validation.normalised ? [] : closestBooks(book).map(b => `${b} ${parseInt(chapter)}:${parseInt(verse)}${verseEnd ? '-' + parseInt(verseEnd) : ''}`);
    return res.status(422).json({ error: validation.message + (books.length ? ' Did you mean:' : ''), code: validation.code, suggestions, ...(books.length ? { books } : {}) });
  }

  // Use normalised book name for DB lookup
  const normalisedBook = validation.normalised || book;
  const result = await getPassage(normalisedBook, parseInt(chapter), parseInt(verse), verseEnd ? Math.min(parseInt(verseEnd), parseInt(verse) + 9) : undefined, translation, { live: true, allowUnverified: manual === '1' });

  if (!result) {
    return res.status(404).json({
      error: `Could not retrieve ${normalisedBook} ${chapter}:${verse} in ${translation}`
    });
  }

  res.json(result);
});

// Next / previous verse or chapter from a reference (operator buttons and
// keys, presentation clickers)
router.get('/verse/step', async (req, res) => {
  const { book, chapter, verse, verseEnd, dir = 'next', unit = 'verse', translation = 'KJV', manual } = req.query;
  const name = normaliseBook(book);
  if (!name || !/^\d+$/.test(chapter || '') || !/^\d+$/.test(verse || '')) return res.status(400).json({ error: 'book, chapter and verse are required' });
  // Batch rapid clicker/operator presses in one local navigation request.
  // Bound the count so a malformed request cannot traverse the whole Bible.
  const count = Math.max(1, Math.min(20, parseInt(req.query.count || '1', 10) || 1));
  let target = { book: name, chapter: parseInt(chapter), verse: parseInt(verse), verseEnd: verseEnd ? parseInt(verseEnd) : undefined };
  for (let i = 0; i < count; i++) {
    const next = step(target, dir === 'prev' ? 'prev' : 'next', unit === 'chapter' ? 'chapter' : 'verse', translation);
    if (!next) return res.status(404).json({ error: dir === 'prev' ? 'This is the first verse of the Bible.' : 'This is the last verse of the Bible.' });
    target = next;
  }
  const result = await getPassage(target.book, target.chapter, target.verse, undefined, translation, { live: true, allowUnverified: manual === '1' });
  if (!result) return res.status(404).json({ error: `Could not retrieve ${target.book} ${target.chapter}:${target.verse} in ${translation}` });
  res.json(result);
});

// Find a passage from words: a quotation (exact, partial, misspelt or from
// another edition), what a verse says, or a Bible event. Ranked, each with its
// reference or range, edition, wording, what matched and a score out of 100.
router.get('/search', async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 400);
  if (q.split(/\s+/).length < 2) return res.status(400).json({ error: 'Type a few words of the verse.' });
  const requested = String(req.query.translation || 'KJV').trim().toUpperCase();
  const translation = /^[A-Z0-9]{1,12}$/.test(requested) ? requested : 'KJV';
  const scripture = require('../services/scriptureSearch');
  try {
    const started = latency.now(), gone = new AbortController();
    res.on('close', () => { if (!res.writableEnded) gone.abort(); });   // the operator typed something else
    const answer = await scripture.search(q, translation, 5, { signal: gone.signal });
    if (gone.signal.aborted) return;
    latency.record(answer.partial ? 'server.search.partial' : 'server.search', latency.now() - started);
    res.json(answer);
  } catch (err) {
    console.error('[Search]', err.message);
    res.status(500).json({ error: 'The search could not be completed: ' + err.message });
  }
});

// Warm only the edition the Operator has selected. The index is built in
// the background and never modifies bible.db; unavailable/API-only editions
// are rejected rather than spending time building an empty local index.
// Which search indexes are ready. Searching works without them, a little
// slower and without guessing at misspelt words.
router.get('/search/status', (req, res) => {
  const quotes = require('../services/quoteMatch'), finder = require('../services/verseFinder');
  const code = String(req.query.translation || 'KJV').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || 'KJV';
  const quotations = quotes.isReady(), words = finder.isReady(), edition = quotes.translationReady(code);
  res.json({ ready: quotations && words, quotations, words, edition: { code, ready: edition } });
});
router.get('/search/warm', (req, res) => {
  const code = String(req.query.translation || 'KJV').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || 'KJV';
  const installed = localTranslations();
  if (!installed[code]) return res.status(404).json({ error: code + ' is not stored locally' });
  if (!hasLocalText(code)) return res.status(404).json({ error: code + ' has no locally stored Bible text to index' });
  require('../services/quoteMatch').warmUpTranslation(code);
  res.status(202).json({ warming: code });
});

router.get('/translations', async (req, res) => {
  res.json(await listTranslations());
});

module.exports = router;
