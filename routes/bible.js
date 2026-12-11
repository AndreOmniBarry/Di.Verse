const express = require('express');
const router = express.Router();
const { getPassage, listTranslations, localTranslations, getDb, getBookNum } = require('../services/bibleDb');
const { validateReference, normaliseBook } = require('../services/validation');
const { step } = require('../services/navigation');

// Local story preview: prepare the complete passage for operator review without
// calling AI or remote APIs. The reference can therefore be ready immediately;
// text is returned only from the exact selected local translation.
router.get('/story/passage', (req, res) => {
  const title = String(req.query.title || '').trim().slice(0, 160);
  const requested = String(req.query.translation || 'KJV').trim().toUpperCase();
  const translation = /^[A-Z0-9]{1,12}$/.test(requested) ? requested : 'KJV';
  const stories = require('../services/stories');
  const story = stories.STORIES.find(item => item.title === title);
  if (!story) return res.status(404).json({ error: 'Story not found in the story index.' });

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
    return res.status(422).json({ error: validation.message, code: validation.code, suggestions });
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

// Find a verse from words: "i wish above all things that thou mayest
// prosper", "the man Isaac sowed in the land". Exact quotes first, then the
// verses sharing the most telling words. KJV text, with how sure it is.
router.get('/search', (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 400);
  if (q.split(/\s+/).length < 2) return res.status(400).json({ error: 'Type a few words of the verse.' });
  const quotes = require('../services/quoteMatch');
  const finder = require('../services/verseFinder');
  const requested = String(req.query.translation || 'KJV').trim().toUpperCase();
  const translation = /^[A-Z0-9]{1,12}$/.test(requested) ? requested : 'KJV';
  const out = [], seen = new Set();
  const add = (r, how, sure, sourceTranslation = 'KJV') => {
    const end = Number(r.verseEnd || r.verse_end || r.verse);
    const key = r.reference || (r.book + ' ' + r.chapter + ':' + r.verse + (end > r.verse ? '-' + end : ''));
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ reference: key, book: r.book, chapter: r.chapter, verse: r.verse,
      ...(end > r.verse ? { verseEnd: end } : {}), text: r.text || finder.verseText(r.book, r.chapter, r.verse),
      translation: r.translation || sourceTranslation, how, sure });
  };

  // A deliberately typed phrase must be checked against the edition the
  // operator actually selected before any cross-edition or fuzzy matching.
  const exact = quotes.matchInTranslation(q, translation, 5);
  if (exact.length) {
    const unique = exact.length === 1;
    exact.forEach(r => add(r, 'exact-selected', unique, translation));
    return res.json({ results: out.slice(0, 5), best: unique ? out[0].reference : null, matchedTranslation: translation });
  }

  // Keep the established KJV quotation path and tolerant spoken/paraphrase
  // finder as fallbacks when the selected edition has no exact phrase.
  for (const r of quotes.match(q)) add(r, 'quote', r.strong, 'KJV');
  const found = finder.find(q, 5);
  const verdict = finder.judge(found);
  if (verdict) {
    const clear = verdict === 'strong' || (verdict === 'suggest' && found[1] && found[0].score / found[1].score >= 1.35);
    if (clear) add(found[0], 'words', true, 'KJV');
    else if (verdict === 'suggest') found.slice(0, 3).forEach(r => add(r, 'words', false, 'KJV'));
  }
  res.json({ results: out.slice(0, 5), best: out[0] && out[0].sure ? out[0].reference : null, matchedTranslation: translation });
});

// Warm only the edition the Operator has selected. The index is built in
// the background and never modifies bible.db; unavailable/API-only editions
// are rejected rather than spending time building an empty local index.
router.get('/search/warm', (req, res) => {
  const code = String(req.query.translation || 'KJV').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || 'KJV';
  const installed = localTranslations();
  if (!installed[code]) return res.status(404).json({ error: code + ' is not stored locally' });
  const count = getDb().prepare("SELECT COUNT(*) AS n FROM verses WHERE translation = ? AND COALESCE(substr(source, 1, 3), '') != 'ai_'").get(code).n;
  if (!count) return res.status(404).json({ error: code + ' has no locally stored Bible text to index' });
  require('../services/quoteMatch').warmUpTranslation(code);
  res.status(202).json({ warming: code });
});

router.get('/translations', async (req, res) => {
  res.json(await listTranslations());
});

module.exports = router;