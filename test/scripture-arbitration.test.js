'use strict';

// P0 reference arbitration: the actual live-service failures and the
// specification's acceptance scenarios (CRITICAL_RELIABILITY_PROGRAMME.md,
// section 3, P0), at route level against an isolated server, plus the
// non-regression guards that keep ordinary sermon language and real
// citations working. Written before the fix: against 691d653 the arbitration
// cases fail.
//
// Run through `npm test` (or `node scripts/run-tests.js test/<this file>`),
// never `node --test` directly: the server here gets its own copy of the
// disposable test database.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const net = require('node:net');
const os = require('node:os');
const fs = require('node:fs');
const { spawn, spawnSync } = require('node:child_process');
const { parse, parseAll } = require('../services/parser');

const display = r => r ? r.book + ' ' + r.chapter + ':' + r.verse + (r.verseEnd ? '-' + r.verseEnd : '') : null;
const refs = list => (list || []).map(d => d.reference || display(d));

let server, base, serverData, stateFile;

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const port = s.address().port; s.close(() => resolve(port)); });
  });
}

test.before(async () => {
  const port = await freePort();
  base = 'http://127.0.0.1:' + port;
  const sourceDb = path.join(process.env.DIVERSE_DATA || path.resolve(__dirname, '..'), 'db', 'bible.db');
  if (!fs.existsSync(sourceDb)) throw new Error('Test source Bible database not found: ' + sourceDb);
  serverData = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-arbitration-data-'));
  fs.mkdirSync(path.join(serverData, 'db'), { recursive: true });
  const copy = spawnSync('sqlite3', [sourceDb, ".backup '" + path.join(serverData, 'db', 'bible.db') + "'"], { encoding: 'utf8' });
  if (copy.status !== 0) throw new Error('Could not copy the test database: ' + (copy.stderr || copy.stdout));
  stateFile = path.join(serverData, 'state.json');
  server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(port), DIVERSE_DATA: serverData, DIVERSE_NO_BROWSER: '1', DIVERSE_STATE_FILE: stateFile,
      OPENAI_API_KEY: '', ANTHROPIC_API_KEY: '', GROQ_API_KEY: '', GEMINI_API_KEY: '', APIBIBLE_KEY: '', VMIX_URL: '' },
    stdio: 'pipe',
  });
  for (let i = 0; i < 300; i++) {
    try { if ((await fetch(base + '/api/version')).ok) return; } catch (_) {}
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('Di.Verse test server did not start');
});

test.after(async () => {
  if (server && server.exitCode === null && server.signalCode === null) {
    const exited = new Promise(r => server.once('exit', r));
    server.kill();
    await exited;
  }
  if (serverData) fs.rmSync(serverData, { recursive: true, force: true });
});

// Each scenario is a fresh listening session: cross-utterance memory starts
// empty, and its speech times are offsets from now (the server accepts
// heardAt within 5 minutes of its own clock).
async function session() {
  const r = await fetch(base + '/api/detect/reset', { method: 'POST' });
  assert.equal(r.ok, true, 'the detection memory can be reset for a new session');
  return Date.now();
}

async function detect(text, opts = {}) {
  const response = await fetch(base + '/api/detect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, activeTranslation: 'KJV', fast: true, cues: false, via: 'captions', ...opts }),
  });
  assert.equal(response.ok, true, 'detection route responds');
  return response.json();
}

const primary = r => r && r.verseData ? r.verseData.reference : null;
const show = r => JSON.stringify({ type: r.type, primary: primary(r), also: refs(r.also), candidates: refs(r.candidates), retract: refs(r.retract), intent: r.intent, stale: r.stale });

// ── Specification acceptance scenarios ──

test('scenario 1: several rejected references then the correct one → only the correct one is actionable, the rejected are retracted', async () => {
  const t = await session();
  const r = await detect('That is not correct. Malachi 3:8 is not the passage. Hebrews 7:3 is also wrong. The correct passage is Revelation 1:6.', { heardAt: t });
  assert.equal(r.type, 'explicit', show(r));
  assert.equal(primary(r), 'Revelation 1:6', show(r));
  assert.deepEqual(refs(r.also), [], show(r));
  assert.deepEqual(refs(r.candidates), [], show(r));
  assert.deepEqual(refs(r.retract).sort(), ['Hebrews 7:3', 'Malachi 3:8'], show(r));
});

test('scenario 2: "Not John 3:16; I mean John 3:17" → John 3:17 only', async () => {
  const t = await session();
  const r = await detect('Not John 3:16; I mean John 3:17.', { heardAt: t });
  assert.equal(primary(r), 'John 3:17', show(r));
  assert.deepEqual(refs(r.also), [], show(r));
  assert.deepEqual(refs(r.retract), ['John 3:16'], show(r));
});

test('scenario 3: "It is not Revelation 1:6" → no actionable scripture', async () => {
  const t = await session();
  const r = await detect('It is not Revelation 1:6.', { heardAt: t });
  assert.equal(r.type, 'none', show(r));
  assert.equal(r.verseData, undefined, show(r));
  assert.deepEqual(refs(r.retract), ['Revelation 1:6'], show(r));
});

test('scenario 4: a rejected first reference, then a positive replacement → the replacement only', async () => {
  const t = await session();
  const r = await detect('John 3:16 is not the passage; today we are using Romans 8:28 instead.', { heardAt: t });
  assert.equal(primary(r), 'Romans 8:28', show(r));
  assert.deepEqual(refs(r.also), [], show(r));
  assert.deepEqual(refs(r.retract), ['John 3:16'], show(r));
});

test('scenario 5: two references cited together → both kept in spoken order, and the operator decides (no auto-push)', async () => {
  const t = await session();
  const r = await detect('Romans 8:28 and Philippians 4:13.', { heardAt: t });
  assert.equal(primary(r), 'Romans 8:28', show(r));
  assert.deepEqual(refs(r.also), ['Philippians 4:13'], show(r));
  assert.deepEqual(refs(r.retract), [], show(r));
  assert.ok(!('autoPushEligible' in r), 'no auto-push flag exists: ' + show(r));
});

test('scenario 6a: correction in the next caption fragment ("that is not the passage") retracts the reference just cited', async () => {
  const t = await session();
  const first = await detect('Turn with me to Malachi 3:8.', { heardAt: t });
  assert.equal(primary(first), 'Malachi 3:8', show(first));
  const second = await detect('No, sorry, that is not the passage. The correct passage is Revelation 1:6.', { heardAt: t + 3000 });
  assert.equal(primary(second), 'Revelation 1:6', show(second));
  assert.deepEqual(refs(second.retract), ['Malachi 3:8'], show(second));
});

test('scenario 6b: an interim caption naming a reference, then the final sentence rejecting it → retracted, never auto-pushed', async () => {
  const t = await session();
  const interim = await detect('Malachi 3:8', { heardAt: t, interim: true, via: undefined });
  assert.ok(!('autoPushEligible' in interim), 'no auto-push flag exists: ' + show(interim));
  const final = await detect('Malachi 3:8 is not the passage.', { heardAt: t + 400 });
  assert.equal(final.type, 'none', show(final));
  assert.deepEqual(refs(final.retract), ['Malachi 3:8'], show(final));
});

test('scenario 6c: captions, then a later Whisper result correcting them → the correction wins and the first is retracted', async () => {
  const t = await session();
  const caption = await detect('Turn to John 3:16.', { heardAt: t });
  assert.equal(primary(caption), 'John 3:16', show(caption));
  const whisper = await detect('Turn to John 3:16. No, not John 3:16, I mean John 3:17.', { heardAt: t + 2500, via: 'whisper' });
  assert.equal(primary(whisper), 'John 3:17', show(whisper));
  assert.deepEqual(refs(whisper.retract), ['John 3:16'], show(whisper));
});

test('scenario 7: a delayed Whisper result from earlier speech cannot reintroduce a reference the newer speech rejected', async () => {
  const t = await session();
  const correction = await detect('John 3:16 is not the passage, it is John 3:17.', { heardAt: t + 5000 });
  assert.equal(primary(correction), 'John 3:17', show(correction));
  assert.deepEqual(refs(correction.retract), ['John 3:16'], show(correction));
  // Whisper, slower, returns the words heard five seconds earlier
  const late = await detect('Turn to John 3:16.', { heardAt: t, via: 'whisper' });
  assert.equal(late.type, 'none', 'the rejected verse must not come back, not even as a queue suggestion ' + show(late));
  // …but the preacher can still cite it again later, on purpose
  const again = await detect('Now let us turn back to John 3:16.', { heardAt: t + 30000 });
  assert.equal(primary(again), 'John 3:16', show(again));
});

test('scenario 7b: a delayed result for a reference that was not rejected is still kept, as a queue-only stale result', async () => {
  const t = await session();
  await detect('John 3:16 is not the passage, it is John 3:17.', { heardAt: t + 5000 });
  const late = await detect('Turn to Romans 8:28.', { heardAt: t, via: 'whisper' });
  assert.equal(primary(late), 'Romans 8:28', show(late));
  assert.equal(late.stale, true, show(late));
  assert.ok(!('autoPushEligible' in late), 'no auto-push flag exists: ' + show(late));
});

test('a book said in one sentence, its numbers in the next: eligible like a named reference; a rejected book is never joined', async () => {
  const t = await session();
  await detect('Let us turn with me to the book of Romans.', { heardAt: t });
  const joined = await detect('Chapter eight verse twenty eight.', { heardAt: t + 2000 });
  assert.equal(primary(joined), 'Romans 8:28', show(joined));
  assert.ok(['cited', 'assembled'].includes(joined.intent), 'joined like a named reference ' + show(joined));
  assert.ok(!('autoPushEligible' in joined), 'no auto-push flag exists: ' + show(joined));
  const t2 = await session();
  await detect('We are not going to the book of Romans.', { heardAt: t2 });
  const after = await detect('Chapter eight verse twenty eight.', { heardAt: t2 + 2000 });
  assert.notEqual(primary(after), 'Romans 8:28', show(after));
});

// ── Negation must be scoped: ordinary sermon language is not a rejection ──

test('guard: "not" that does not govern the reference ("Do not be afraid, Isaiah 41:10") keeps the citation', async () => {
  const t = await session();
  const r = await detect('Do not be afraid, for Isaiah 41:10 says I am with you.', { heardAt: t });
  assert.equal(primary(r), 'Isaiah 41:10', show(r));
  assert.deepEqual(refs(r.retract), [], show(r));
});

test('guard: "John 3:16 is not just a verse" keeps the citation', async () => {
  const t = await session();
  const r = await detect('John 3:16 is not just a verse; it is the whole gospel.', { heardAt: t });
  assert.equal(primary(r), 'John 3:16', show(r));
  assert.deepEqual(refs(r.retract), [], show(r));
});

test('guard: "not only … but also" keeps both citations in order', async () => {
  const t = await session();
  const r = await detect('Not only John 3:16 but also Romans 5:8 shows the love of God.', { heardAt: t });
  assert.equal(primary(r), 'John 3:16', show(r));
  assert.deepEqual(refs(r.also), ['Romans 5:8'], show(r));
  assert.deepEqual(refs(r.retract), [], show(r));
});

test('guard: an anaphoric "that is not correct" with nothing cited recently retracts nothing and shows nothing', async () => {
  const t = await session();
  const r = await detect('That is not correct, and we know it.', { heardAt: t });
  assert.equal(r.type, 'none', show(r));
  assert.deepEqual(refs(r.retract), [], show(r));
});

test('guard: a reference mentioned as an example or as history is never auto-pushed', async () => {
  const t = await session();
  const r = await detect('Some people quote Jeremiah 29:11 out of context.', { heardAt: t });
  assert.ok(!('autoPushEligible' in r), 'no auto-push flag exists: ' + show(r));
  const t2 = await session();
  const h = await detect('Last week we read Romans 8:28; today turn to Romans 12:1.', { heardAt: t2 });
  assert.equal(primary(h), 'Romans 12:1', 'the reference cited for today comes first ' + show(h));
});

// ── No auto-push: the server never marks any detection for automatic projection ──

test('no auto-push: a single, final, named reference is identified as cited and carries no auto-push flag', async () => {
  const t = await session();
  const r = await detect('Turn to John 3:16.', { heardAt: t });
  assert.equal(primary(r), 'John 3:16', show(r));
  assert.ok(!('autoPushEligible' in r), 'no auto-push flag exists: ' + show(r));
  assert.equal(r.intent, 'cited', show(r));
});

test('auto-push: a quoted verse (no reference named) is never eligible', async () => {
  const t = await session();
  const r = await detect('For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish.', { heardAt: t });
  if (r.type === 'explicit') {
    assert.ok(!('autoPushEligible' in r), 'no auto-push flag exists: ' + show(r));
    assert.notEqual(r.intent, 'cited', show(r));
  }
});

test('auto-push: a rolling-AI window request is never eligible, even for a named reference', async () => {
  const t = await session();
  const r = await detect('Turn to John 3:16.', { heardAt: t, ai: true, via: undefined });
  assert.ok(!('autoPushEligible' in r), 'no auto-push flag exists: ' + show(r));
});

test('auto-push: a reference whose number may have been misheard (alternatives offered) is not eligible', async () => {
  const t = await session();
  const r = await detect('Turn to Psalm 11.', { heardAt: t });
  if (r.candidates && r.candidates.length) assert.ok(!('autoPushEligible' in r), 'no auto-push flag exists: ' + show(r));
});

// ── Punctuation, route level ──

test('punctuation: Whisper-style punctuated spoken numbers reach the right verse through the route', async () => {
  const cases = [
    ['Turn to John chapter three verse sixteen.', 'John 3:16'],
    ['Romans chapter eight verse twenty eight.', 'Romans 8:28'],
    ['Romans chapter eight, verse twenty-eight.', 'Romans 8:28'],
  ];
  for (const [spoken, expected] of cases) {
    const t = await session();
    const r = await detect(spoken, { heardAt: t });
    assert.equal(primary(r), expected, spoken + ' ' + show(r));
  }
});

// ── Parser guards: separators, ranges, numbered books, ordinals, chapter-only, ordinary language ──

test('parser: punctuation does not corrupt numbered books, ranges, chapter-only references or ordinals', () => {
  const cases = [
    ['First Corinthians chapter thirteen, verse four.', '1 Corinthians 13:4'],
    ['Second Timothy three sixteen.', '2 Timothy 3:16'],
    ['Read John 3:16-18.', 'John 3:16-18'],
    ['Read John chapter three, verses sixteen to eighteen.', 'John 3:16-18'],
    ['Turn to Psalm twenty-three.', 'Psalms 23:1'],
    ['Genesis 1.1, then Genesis 2.3.', 'Genesis 1:1'],
    ['Jude verse three.', 'Jude 1:3'],
  ];
  for (const [spoken, expected] of cases) assert.equal(display(parse(spoken)), expected, spoken);
  assert.deepEqual(parseAll('Genesis 1.1, then Genesis 2.3.').map(display), ['Genesis 1:1', 'Genesis 2:3']);
});

test('parser: ordinary sermon language with numbers and punctuation is not a reference', () => {
  for (const spoken of [
    'On the third day, twenty-eight people came.',
    'Martin Luther posted ninety-five theses.',
    'We have three services, at nine, eleven, and six.',
    'Mark my words, twenty-one days from now.',
  ]) assert.equal(parse(spoken), null, spoken);
});
