const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const seeded = fs.existsSync(path.join(__dirname, '../db/bible.db'));
const quotes = require('../services/quoteMatch');
const ref = m => m.length ? `${m[0].book} ${m[0].chapter}:${m[0].verse}${m[0].strong ? '' : ' (suggest)'}` : null;

test('live quote matching never blocks while the index is cold, then works when warm', { skip: !seeded && 'run npm run seed first' }, async () => {
  quotes._reset();
  assert.deepStrictEqual(quotes.matchReady('the Lord is my shepherd I shall not want'), []);
  await quotes.ready();
  assert.strictEqual(ref(quotes.matchReady('the Lord is my shepherd I shall not want')), 'Psalms 23:1');
});

test('quoted verses are recognised without a reference', { skip: !seeded && 'run npm run seed first' }, () => {
  assert.strictEqual(ref(quotes.match('I wish above all things that thou mayest prosper')), '3 John 1:2');
  assert.strictEqual(ref(quotes.match('the Lord is my shepherd I shall not want')), 'Psalms 23:1');
  assert.strictEqual(ref(quotes.match('I can do all things through Christ which strengtheneth me')), 'Philippians 4:13');
  assert.strictEqual(ref(quotes.match('they that wait upon the Lord shall renew their strength')), 'Isaiah 40:31');
  assert.strictEqual(ref(quotes.match('the joy of the Lord is your strength')), 'Nehemiah 8:10 (suggest)');
});

test('ordinary speech and stock phrases are not matched', { skip: !seeded && 'run npm run seed first' }, () => {
  assert.strictEqual(ref(quotes.match('we thank God for this beautiful morning and we bless his name')), null);
  assert.strictEqual(ref(quotes.match('and it came to pass that the lord spake unto moses saying')), null);
  assert.strictEqual(ref(quotes.match('I wish above all tales that that may prosper and be in helps')), null);
});

test('manual phrase matching checks exact words in the selected installed translation', { skip: !seeded && 'run npm run seed first' }, () => {
  const db = require('../services/bibleDb').getDb();
  db.prepare("DELETE FROM verses WHERE translation = 'ZZSEARCH'").run();
  const insert = db.prepare('INSERT INTO verses (translation, book, book_num, chapter, verse, text, source) VALUES (?, ?, ?, ?, ?, ?, ?)');
  insert.run('ZZSEARCH', 'Philippians', 50, 4, 6, 'Be anxious for nothing, but in everything by prayer and supplication.', 'qa_fixture');
  insert.run('ZZSEARCH', 'Ezekiel', 26, 37, 3, 'Son of man, can these bones live?', 'qa_fixture');
  quotes.invalidateTranslation('ZZSEARCH');
  try {
    const anxious = quotes.matchInTranslation('BE, anxious for nothing!', 'ZZSEARCH');
    assert.deepStrictEqual(anxious.map(r => r.reference), ['Philippians 4:6']);
    assert.strictEqual(anxious[0].translation, 'ZZSEARCH');
    assert.strictEqual(anxious[0].text, 'Be anxious for nothing, but in everything by prayer and supplication.',
      'return the publisher/imported text with its original punctuation');
    const bones = quotes.matchInTranslation('Can these bones live?', 'ZZSEARCH');
    assert.deepStrictEqual(bones.map(r => r.reference), ['Ezekiel 37:3']);
    assert.strictEqual(bones[0].text, 'Son of man, can these bones live?');
    assert.deepStrictEqual(quotes.matchInTranslation('nothing for anxious be', 'ZZSEARCH'), [], 'word order must remain exact');

    // AI cache rows are not edition text and must never be considered an exact
    // match, even when their wording happens to match the query perfectly.
    insert.run('ZZSEARCH', 'Genesis', 1, 1, 1, 'A synthetic AI-only phrase for exclusion testing.', 'ai_generated');
    quotes.invalidateTranslation('ZZSEARCH');
    assert.deepStrictEqual(quotes.matchInTranslation('A synthetic AI-only phrase', 'ZZSEARCH'), []);
  } finally {
    db.prepare("DELETE FROM verses WHERE translation = 'ZZSEARCH'").run();
    quotes.invalidateTranslation('ZZSEARCH');
  }
});

test('selected-edition exact phrase search reports cold and warm timings', { skip: !seeded && 'run npm run seed first' }, () => {
  const { performance } = require('node:perf_hooks');
  quotes.invalidateTranslation('KJV');
  const coldStart = performance.now();
  const cold = quotes.matchInTranslation('The LORD is my shepherd', 'KJV');
  const coldMs = performance.now() - coldStart;
  assert.ok(cold.some(r => r.reference === 'Psalms 23:1'), JSON.stringify(cold));

  const warmStart = performance.now();
  for (let i = 0; i < 100; i++) {
    const result = quotes.matchInTranslation('The LORD is my shepherd', 'KJV');
    assert.ok(result.some(r => r.reference === 'Psalms 23:1'));
  }
  const warm100Ms = performance.now() - warmStart;
  console.log('[Exact phrase QA] KJV cold index+lookup: ' + coldMs.toFixed(1) +
    ' ms; 100 warm lookups: ' + warm100Ms.toFixed(1) + ' ms');
});

test('matching is fast', { skip: !seeded && 'run npm run seed first' }, () => {
  quotes.match('warm up');
  const t = Date.now();
  for (let i = 0; i < 100; i++) quotes.match('Trust in the Lord with all thine heart and lean not unto thine own understanding');
  assert.ok(Date.now() - t < 200, `${Date.now() - t} ms for 100`);
});
