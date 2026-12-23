// The first words of a service, spoken before any search index exists: every
// answer comes without one, and is the answer the indexes give later. The index
// build is held back here altogether, so anything that waited for it would hang.
const test = require('node:test');
const assert = require('node:assert');
const express = require('express');
for (const k of ['GROQ_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'APIBIBLE_KEY']) process.env[k] = '';
const background = require('../services/background');
const run = background.run;
const held = [];
background.run = steps => new Promise((ok, no) => held.push(() => run(steps).then(ok, no)));   // before anything starts one
const quotes = require('../services/quoteMatch');
const finder = require('../services/verseFinder');

let server, base;
test.before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api', require('../routes/detect'));
  app.use('/api', require('../routes/bible'));
  await new Promise(ok => { server = app.listen(0, '127.0.0.1', ok); });
  base = 'http://127.0.0.1:' + server.address().port;
});
test.after(() => server.close());

const post = body => fetch(base + '/api/detect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(8000), body: JSON.stringify(body) }).then(r => r.json());
const essence = d => ({ type: d.type, reference: d.reference || (d.verseData && d.verseData.reference) || null, text: d.verseData && d.verseData.text, command: d.command && d.command.kind, auto: d.autoPush });
const current = { book: 'John', chapter: 9, verse: 4, translation: 'KJV' };
const SAID = [
  'turn with me to John chapter 9 verse 4', 'First John chapter one verse nine', 'Romans 8 28 in the ASV', 'John 45 verse 200',
  'I must work the works of him that sent me while it is day the night cometh when no man can work',
  'they that wait upon the Lord shall renew their strength they shall mount up with wings as eagles',
  'for God so loved the world that he gave his only begotten Son', 'next verse', 'previous verse', 'verse 7', 'not John 3 16 I mean John 3 17',
  'please turn to page 45 of your hymn book', 'good morning church how are you all today', 'the bus was late so we walked home together in the rain',
];
// common phrases, and pieces of verses from all over the Bible: here the direct
// reading may miss one, but never show what the index would not
const PIECES = ['the name of the Lord is a strong tower', 'the voice of the Lord is upon the waters', 'a voice crying in the wilderness',
  ...require('../services/bibleDb').getDb().prepare("SELECT text FROM verses WHERE translation = 'KJV' AND rowid % 311 = 7 LIMIT 90").all().map((r, i) => {
    const w = r.text.replace(/[^\w' ]/g, '').split(/\s+/), n = 5 + i % 14, from = i % 3 ? 0 : Math.max(0, w.length - n);
    return w.slice(from, from + n).join(' ');
  })];
const pieces = async () => { const out = []; for (const text of PIECES) out.push(essence(await post({ text, said: text, fast: true, interim: true, cues: true, activeTranslation: 'KJV' }))); return out; };
const ask = async () => {
  const out = [];
  for (const interim of [true, false]) for (const text of SAID) out.push([text, interim, essence(await post({ text, said: text, fast: true, interim, cues: true, activeTranslation: 'KJV', current }))]);
  return out;
};

test('live words, steps and searches are answered while no index exists, and as they are later', async () => {
  const cold = await ask(), coldPieces = await pieces();
  const typed = await (await fetch(base + '/api/search?q=' + encodeURIComponent('works of him that sent me') + '&translation=KJV', { signal: AbortSignal.timeout(8000) })).json();
  assert.strictEqual(typed.best, 'John 9:4');
  assert.deepStrictEqual((await (await fetch(base + '/api/search/status')).json()).ready, false);
  assert.ok(!quotes.isReady() && !finder.isReady() && held.length, 'no request built an index');
  background.run = run;
  held.splice(0).forEach(go => go());
  await Promise.all([quotes.ready(), finder.ready()]);
  const warm = await ask();
  for (let i = 0; i < cold.length; i++) assert.deepStrictEqual(cold[i], warm[i]);
  const warmPieces = await pieces(), shown = coldPieces.filter(d => d.type === 'explicit').length;
  coldPieces.forEach((d, i) => { if (d.type === 'explicit') assert.deepStrictEqual(d, warmPieces[i], PIECES[i]); });
  assert.ok(shown >= 0.8 * warmPieces.filter(d => d.type === 'explicit').length, 'and most quotations are recognised already: ' + shown);
  assert.ok(cold.some(c => c[2].reference && c[2].reference.book === 'Isaiah' && c[2].type === 'explicit'), 'a quotation was recognised without an index');
  assert.deepStrictEqual((await (await fetch(base + '/api/search/status')).json()).ready, true);
});
