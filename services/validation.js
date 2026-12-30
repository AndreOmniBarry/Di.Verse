const { getDb } = require('./bibleDb');
const { resolveBook } = require('./parser');
const { BOOKS } = require('./books');

// Normalise book name — handles lowercase, shorthand, common variations
function normaliseBook(input) {
  const map = {
    'gen':'Genesis','exo':'Exodus','lev':'Leviticus','num':'Numbers',
    'deu':'Deuteronomy','deut':'Deuteronomy','jos':'Joshua','jdg':'Judges',
    'jug':'Judges','rut':'Ruth','1sa':'1 Samuel','2sa':'2 Samuel',
    '1ki':'1 Kings','2ki':'2 Kings','1ch':'1 Chronicles','2ch':'2 Chronicles',
    'ezr':'Ezra','neh':'Nehemiah','est':'Esther','job':'Job',
    'psa':'Psalms','pss':'Psalms','pro':'Proverbs','ecc':'Ecclesiastes',
    'sos':'Song of Solomon','song':'Song of Solomon','isa':'Isaiah',
    'jer':'Jeremiah','lam':'Lamentations','eze':'Ezekiel','ezk':'Ezekiel',
    'dan':'Daniel','hos':'Hosea','joe':'Joel','amo':'Amos','oba':'Obadiah',
    'jon':'Jonah','mic':'Micah','nah':'Nahum','hab':'Habakkuk',
    'zep':'Zephaniah','hag':'Haggai','zec':'Zechariah','mal':'Malachi',
    'mat':'Matthew','matt':'Matthew','mar':'Mark','mrk':'Mark',
    'luk':'Luke','joh':'John','jhn':'John','act':'Acts','rom':'Romans',
    '1co':'1 Corinthians','1cor':'1 Corinthians','2co':'2 Corinthians',
    '2cor':'2 Corinthians','gal':'Galatians','eph':'Ephesians',
    'phi':'Philippians','php':'Philippians','col':'Colossians',
    '1th':'1 Thessalonians','2th':'2 Thessalonians','1ti':'1 Timothy',
    '1tim':'1 Timothy','2ti':'2 Timothy','2tim':'2 Timothy',
    'tit':'Titus','phm':'Philemon','heb':'Hebrews','jam':'James',
    'jas':'James','1pe':'1 Peter','1pet':'1 Peter','2pe':'2 Peter',
    '2pet':'2 Peter','1jo':'1 John','1joh':'1 John','2jo':'2 John',
    '3jo':'3 John','jud':'Jude','rev':'Revelation',
  };

  if (!input) return null;
  const lower = String(input).toLowerCase().trim();

  // Try direct shorthand match
  if (map[lower]) return map[lower];

  // Full names, spoken forms ("first corinthians", "psalm") and unique
  // prefixes. No first-3-letters guess: "Judges" is not "Jude" and
  // "Philemon" is not "Philippians".
  const book = resolveBook(lower);
  return book ? book.name : null;
}

// Books a misspelt name may have meant ("jhon", "phillipians"), nearest first.
// Only for a name typed by hand, and only ever offered for the person to choose.
function closestBooks(raw) {
  const typed = String(raw || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (typed.length < 3) return [];
  if (typed.length > 20) return [];
  const plain = name => name.toLowerCase().replace(/[^a-z0-9]/g, '');
  const ranked = BOOKS.map(b => ({ name: b.name, off: Math.min(distance(typed, plain(b.name)), distance(typed, plain(b.name).replace(/s$/, ''))) })).sort((a, b) => a.off - b.off);
  const limit = typed.length < 6 ? 1 : 2, best = ranked[0].off;
  const near = best <= limit ? ranked.filter(b => b.off === best) : [];
  return near.length <= 3 ? near.map(b => b.name) : [];
}
// Letters added, dropped, changed, or two neighbours swapped
function distance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
}

function validateReference(rawBook, chapter, verse) {
  const db = getDb();

  // Normalise the book name first
  const book = normaliseBook(rawBook);

  if (!book) return {
    valid: false,
    code: 'BOOK_NOT_FOUND',
    message: `There is no Bible book called “${String(rawBook).slice(0, 40)}”.`,
    normalised: null
  };

  const chapterRow = db.prepare(
    `SELECT max_verse FROM bible_structure WHERE book = ? AND chapter = ?`
  ).get(book, chapter);

  if (!chapterRow) {
    const maxChapter = db.prepare(
      `SELECT MAX(chapter) as m FROM bible_structure WHERE book = ?`
    ).get(book)?.m;
    return {
      valid: false,
      code: 'CHAPTER_NOT_FOUND',
      message: `${book} only has ${maxChapter} chapter${maxChapter > 1 ? 's' : ''}. Chapter ${chapter} does not exist.`,
      normalised: book
    };
  }

  if (verse > chapterRow.max_verse) return {
    valid: false,
    code: 'VERSE_EXCEEDS_CHAPTER',
    message: `${book} chapter ${chapter} ends at verse ${chapterRow.max_verse}. Verse ${verse} does not exist.`,
    normalised: book
  };

  return { valid: true, normalised: book };
}

module.exports = { validateReference, normaliseBook, closestBooks };