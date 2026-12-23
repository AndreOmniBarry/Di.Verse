// Reading a passage in an edition this computer cannot supply: one set of
// time limits for the passage, not one for every verse (v1.12.2).
const test = require('node:test');
const assert = require('node:assert');
const apiBible = require('../services/apiBible');
const { getPassage, getDb } = require('../services/bibleDb');

const real = apiBible.getVerse;
test.afterEach(() => { apiBible.getVerse = real; });

test('an edition nobody can supply is asked for once, and every verse falls back, labelled', async () => {
  let asked = 0;
  apiBible.getVerse = async () => { asked++; await new Promise(r => setTimeout(r, 60)); return { error: 'timed out' }; };
  const p = await getPassage('John', 3, 1, 10, 'NLT', { live: true });
  assert.strictEqual(asked, 1);
  assert.strictEqual(p.reference, 'John 3:1-10');
  assert.strictEqual(p.fallback, true);
  assert.strictEqual(p.translation, 'KJV', 'never another text under the edition\'s name');
  assert.match(p.fallbackReason, /10 of 10 verses/);
});

test('an edition that can be supplied is still fetched verse by verse', async () => {
  const asked = [];
  apiBible.getVerse = async (n, book, chapter, verse, translation) => { asked.push(verse); return { reference: `${book} ${chapter}:${verse}`, book, chapter, verse, translation, text: 'text ' + verse, source: 'apibible' }; };
  const p = await getPassage('John', 3, 1, 5, 'NLT', { live: true });
  assert.deepStrictEqual(asked.sort(), [1, 2, 3, 4, 5]);
  assert.strictEqual(p.translation, 'NLT');
  assert.ok(!p.fallback);
});

test('a partly stored edition keeps its own verses; the missing ones cost one attempt', async () => {
  const db = getDb(), insert = db.prepare('INSERT INTO verses (translation, book, book_num, chapter, verse, text, source) VALUES (?, ?, ?, ?, ?, ?, ?)');
  for (const v of [1, 2, 9]) insert.run('AMP', 'John', 43, 3, v, 'AMP fixture ' + v, 'qa_fixture');
  let asked = 0;
  apiBible.getVerse = async () => { asked++; return { error: 'not in this plan' }; };
  try {
    const p = await getPassage('John', 3, 1, 10, 'AMP', { live: true });
    assert.ok(asked <= 3, asked + ' attempts');      // at most the three already under way
    assert.match(p.text, /AMP fixture 1.*AMP fixture 2.*AMP fixture 9/);
    assert.strictEqual(p.fallback, true);
    assert.match(p.fallbackReason, /7 of 10 verses/);
  } finally { db.prepare("DELETE FROM verses WHERE translation = 'AMP' AND source = 'qa_fixture'").run(); }
});
