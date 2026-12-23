// The phrase index of an edition: three are kept, and going round four must
// neither lose one nor mix them, nor may an import leave an old one in use.
const test = require('node:test');
const assert = require('node:assert');
const quotes = require('../services/quoteMatch');
const { getDb } = require('../services/bibleDb');

const EDITIONS = ['KJV', 'ASV', 'YLT', 'BBE'];
const john316 = code => getDb().prepare("SELECT text FROM verses WHERE translation = ? AND book = 'John' AND chapter = 3 AND verse = 16").get(code).text;
const finds = async code => {
  assert.ok(quotes.translationReady(code), code);
  const hits = await quotes.matchInTranslation(john316(code), code);
  assert.deepStrictEqual(hits.map(h => [h.reference, h.translation, h.text]), [['John 3:16', code, john316(code)]]);
};

test('going round four editions: each is searched in its own words, twice over', async () => {
  for (const code of [...EDITIONS, ...EDITIONS]) { await quotes.readyTranslation(code); await finds(code); }
});

test('several asked for at once, and one dropped while it is being built', async () => {
  quotes.invalidateAllTranslations();
  const all = EDITIONS.map(code => quotes.readyTranslation(code));
  await new Promise(setImmediate);
  quotes.invalidateTranslation('ASV');
  await Promise.all(all);
  for (const code of EDITIONS) { await quotes.readyTranslation(code); await finds(code); }
});

test('everything dropped in mid-build (a restored database): built again, no error left behind', async () => {
  quotes.invalidateAllTranslations();
  const building = quotes.readyTranslation('YLT');
  await new Promise(setImmediate);
  quotes.invalidateAllTranslations();
  await building;
  await quotes.readyTranslation('YLT');
  await finds('YLT');
});
