// Search without waiting for an index, and indexes kept between starts
// (services/bibleScan.js, searchCache.js). The copy of the Bible used here is
// this test's own.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const cache = require('../services/searchCache');
const quotes = require('../services/quoteMatch');
const finder = require('../services/verseFinder');
const search = require('../services/scriptureSearch');
const { getDb } = require('../services/bibleDb');

const forget = () => quotes._reset();                      // as after closing Di.Verse: nothing in memory
const files = part => fs.readdirSync(cache.DIR).filter(f => f.startsWith(part) && !f.endsWith('.sum'));
const refs = a => a.results.map(r => r.reference);
// what was built (rather than read from disk) while fn ran
async function built(fn) {
  const log = console.log, warn = console.warn, seen = [], warned = [];
  console.log = m => seen.push(m); console.warn = m => warned.push(m);
  try { await fn(); } finally { console.log = log; console.warn = warn; }
  return { quotes: seen.some(m => /\[Quotes\] Indexed/.test(m)), finder: seen.some(m => /\[Finder\] Indexed/.test(m)), warned };
}
const ready = () => Promise.all([quotes.ready(), finder.ready(), quotes.readyTranslation('ASV')]);

const WORDINGS = ['I must do the works of him that sent me while it is day', 'works of him that sent me', 'the lord is my shepherd i shall not want', 'you will know the truth and the truth will make you free',
  'they that wait upon the lord shall renew their strength', 'isaac sowed in the land and received an hundredfold', 'feeding of the five thousand', 'the joy of the lord is your strength', 'no weapon formed against you shall prosper', 'jesus wept', 'romans 8 28'];

test('with no index at all, searches answer at once, and as they do later', async () => {
  fs.rmSync(cache.DIR, { recursive: true, force: true }); cache._reset();
  forget();
  const cold = [];
  for (const q of WORDINGS) cold.push(await search.search(q, 'ASV'));
  assert.ok(!quotes.isReady() && !finder.isReady(), 'searching built nothing');
  assert.ok(cold[0].partial, 'and says so');
  assert.strictEqual(cold[0].best, 'John 9:4');
  await ready();
  for (let i = 0; i < WORDINGS.length; i++) {
    const warm = await search.search(WORDINGS[i], 'ASV');
    assert.ok(!warm.partial);
    assert.deepStrictEqual([refs(cold[i])[0], cold[i].best], [refs(warm)[0], warm.best], WORDINGS[i]);
  }
});

test('the next start reads the indexes instead of building them, and they are the same', async () => {
  await ready();
  const before = [quotes.match('they that wait upon the lord shall renew their strength'), finder.find('Isaac sold in that land and received a hundredfold', 20), finder.variants('sold')];
  while (!files('quotes').length || !files('finder').length) await new Promise(r => setTimeout(r, 20));
  forget();
  const b = await built(ready);
  assert.deepStrictEqual([b.quotes, b.finder], [false, false]);
  assert.deepStrictEqual([quotes.match('they that wait upon the lord shall renew their strength'), finder.find('Isaac sold in that land and received a hundredfold', 20), finder.variants('sold')], before);
});

test('a damaged file, or one of another version, is thrown away and built again', async () => {
  const hurt = {
    quotes: f => { const b = fs.readFileSync(f); b[b.length >> 1] ^= 255; fs.writeFileSync(f, b); },
    finder: f => fs.writeFileSync(f, fs.readFileSync(f).subarray(0, 5000)),
    phrases_ASV: f => fs.writeFileSync(f, 'not a database'),
  };
  for (const [name, spoil] of Object.entries(hurt)) spoil(path.join(cache.DIR, files(name)[0]));
  forget();
  const b = await built(ready);
  assert.deepStrictEqual([b.quotes, b.finder, b.warned.length], [true, true, 3]);
  assert.strictEqual((await search.search(WORDINGS[1], 'ASV')).best, 'John 9:4');

  while (!files('quotes').length) await new Promise(r => setTimeout(r, 20));
  const f = path.join(cache.DIR, files('quotes')[0]);
  fs.writeFileSync(f, Buffer.from(fs.readFileSync(f).toString('latin1').replace('"version":' + cache.VERSION, '"version":0'), 'latin1'));
  forget();
  assert.ok((await built(ready)).quotes);
});

test('the text changed while Di.Verse was closed: the old index is not used, and goes', async () => {
  while (!files('quotes').length) await new Promise(r => setTimeout(r, 20));
  const old = files('quotes')[0], db = getDb();
  const at = "translation = 'KJV' AND book = 'John' AND chapter = 11 AND verse = 35";
  const text = db.prepare('SELECT text FROM verses WHERE ' + at).get().text;
  forget();
  db.prepare('UPDATE verses SET text = ? WHERE ' + at).run('Jesus sat down among purple elephants singing gladly together.');
  try {
    assert.ok((await built(ready)).quotes);
    assert.strictEqual(quotes.match('Jesus sat down among purple elephants singing gladly together')[0].verse, 35);
    while (files('quotes').includes(old)) await new Promise(r => setTimeout(r, 20));
    assert.strictEqual(files('quotes').length, 1);
  } finally { db.prepare('UPDATE verses SET text = ? WHERE ' + at).run(text); quotes.invalidateTranslation('KJV'); }
  await ready();
  assert.deepStrictEqual(quotes.match('Jesus sat down among purple elephants singing gladly together'), []);
});

test('an index that is behind the text can never put old wording in front of anyone', async () => {
  await ready();
  const db = getDb(), at = "translation = 'ASV' AND book = 'John' AND chapter = 9 AND verse = 4";
  const text = db.prepare('SELECT text FROM verses WHERE ' + at).get().text;
  db.prepare('UPDATE verses SET text = ? WHERE ' + at).run('Something else entirely.');   // behind the index's back
  try { assert.deepStrictEqual(quotes.matchIndexed(text.split(' ').slice(0, 8).join(' '), 'ASV'), []); }
  finally { db.prepare('UPDATE verses SET text = ? WHERE ' + at).run(text); }
  assert.strictEqual(quotes.matchIndexed(text.split(' ').slice(0, 8).join(' '), 'ASV')[0].text, text);
});

test('nothing of this is in bible.db, and without a folder to write to it works from memory', async () => {
  assert.deepStrictEqual(getDb().prepare("SELECT name FROM sqlite_master WHERE name LIKE '%phrase%' OR name LIKE '%exact%' OR name LIKE '%index_cache%'").all(), []);
  forget(); cache._reset();
  const mkdir = fs.mkdirSync;
  fs.mkdirSync = () => { throw new Error('read-only'); };
  try { assert.ok((await built(ready)).quotes); } finally { fs.mkdirSync = mkdir; }
  assert.strictEqual((await quotes.matchIndexed('while it is day', 'ASV'))[0].reference, 'John 9:4');
  cache._reset();
});

test('a disk that fills up while an index is being kept: the index is used all the same', async () => {
  fs.rmSync(cache.DIR, { recursive: true, force: true }); forget(); cache._reset();
  const write = fs.promises.writeFile;
  fs.promises.writeFile = async () => { throw new Error('ENOSPC'); };
  try { assert.ok((await built(ready)).warned.length); await new Promise(r => setTimeout(r, 300)); } finally { fs.promises.writeFile = write; }
  assert.ok(quotes.translationReady('ASV') && quotes.isReady() && finder.isReady());
  assert.strictEqual((await search.search(WORDINGS[1], 'ASV')).best, 'John 9:4');
  assert.deepStrictEqual(files(''), files('').filter(f => /\.tmp$/.test(f)), 'nothing half-written under its final name');
});

test('the operator typing on: a search given up on stops reading', async () => {
  forget();
  const gone = new AbortController();
  gone.abort();
  assert.deepStrictEqual((await search.search('they that wait upon the lord', 'ASV', 5, { signal: gone.signal })).results, []);
  await ready();
});
