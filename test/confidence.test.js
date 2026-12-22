// What may reach the screen by itself (services/confidence.js), and that the
// operator page keeps to it. End to end: test/browser/live-intelligence.js.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { grade, settled } = require('../services/confidence');

const verse = { reference: 'John 3:16', book: 'John', chapter: 3, verse: 16, translation: 'KJV', text: 'For God so loved' };
const named = { type: 'explicit', source: 'parser', intent: 'cited', confidence: 0.97, verseData: verse };
const now = { current: true, final: true, settled: false, markers: false, retracted: false, ai: false, aside: false, asked: true };

test('a verse named outright, alone, in current finished speech may go up', () => {
  assert.strictEqual(grade(named, now), 'project');
  assert.strictEqual(grade({ ...named, intent: 'assembled', confidence: 0.94 }, now), 'project');
});

test('anything that is a reading of what was meant waits for the operator, however sure', () => {
  for (const source of ['quote', 'finder', 'attention', 'ai', undefined]) assert.strictEqual(grade({ ...named, source, confidence: 1 }, now), 'queue', String(source));
  for (const intent of ['inferred', 'mentioned', 'uncertain', undefined]) assert.strictEqual(grade({ ...named, intent, confidence: 1 }, now), 'queue', String(intent));
  assert.strictEqual(grade({ type: 'implicit', confidence: 1, candidates: [verse] }, now), 'queue');
  assert.strictEqual(grade({ type: 'none', stories: [{}] }, now), 'queue');
});

test('doubt of any kind keeps a named verse in the queue', () => {
  const doubts = [{ ...now, current: false }, { ...now, markers: true }, { ...now, retracted: true }, { ...now, ai: true }, { ...now, final: false }, { ...now, aside: true }, { ...now, asked: false }];
  for (const ctx of doubts) assert.strictEqual(grade(named, ctx), 'queue', JSON.stringify(ctx));
  assert.strictEqual(grade({ ...named, also: [verse] }, now), 'queue', 'several references');
  assert.strictEqual(grade({ ...named, candidates: [verse] }, now), 'queue', 'the words quoted point elsewhere');
  assert.strictEqual(grade({ ...named, confidence: 0.92 }, now), 'queue', 'below the level');
  assert.strictEqual(grade({ ...named, verseData: { ...verse, fallback: true } }, now), 'queue', 'another edition stands in');
  assert.strictEqual(grade({ ...named, verseData: { ...verse, verification: 'unverified' } }, now), 'queue', 'unconfirmed wording');
});

test('while still being spoken: only once the preacher has moved on from the reference', () => {
  const live = { ...now, final: false };
  assert.strictEqual(grade(named, { ...live, settled: false }), 'queue');
  assert.strictEqual(grade(named, { ...live, settled: true }), 'project');
  assert.strictEqual(settled('for God so'.split(' ')), true);
  for (const after of ['', 'for God', 'is not the', 'sorry I mean', 'no wait it', 'and it says and', 'and then verse', 'let us go to']) assert.strictEqual(settled(after.split(' ').filter(Boolean)), false, after);
});

test('spoken commands may move the screen; vague ones may not', () => {
  const cue = { type: 'navigate', source: 'cue', confidence: 0.95, verseData: verse, command: { kind: 'step', dir: 'next' } };
  assert.strictEqual(grade(cue, now), 'project');
  assert.strictEqual(grade({ ...cue, command: { ...cue.command, soft: true } }, now), 'queue');
  assert.strictEqual(grade(cue, { ...now, current: false }), 'queue');
});

test('both levels are configurable, and a nonsense setting is ignored', () => {
  try {
    process.env.DIVERSE_SHOW_CONFIDENCE = '0.99';
    assert.strictEqual(grade(named, now), 'queue');
    process.env.DIVERSE_SHOW_CONFIDENCE = 'abc';
    assert.strictEqual(grade(named, now), 'project');
    assert.strictEqual(grade({ ...named, source: 'attention', confidence: 0.5 }, now), 'low');
    process.env.DIVERSE_QUEUE_CONFIDENCE = '0.4';
    assert.strictEqual(grade({ ...named, source: 'attention', confidence: 0.5 }, now), 'queue');
  } finally { delete process.env.DIVERSE_SHOW_CONFIDENCE; delete process.env.DIVERSE_QUEUE_CONFIDENCE; }
});

test('in the operator page, speech reaches the screen through one door only', () => {
  const page = fs.readFileSync(path.join(__dirname, '../public/operator/index.html'), 'utf8').replace(/(^|[^:'"\\])\/\/.*$/gm, '$1');
  const from = page.indexOf('async function handleDetection'), to = page.indexOf('\nfunction reportProblem', from);
  const handler = page.slice(from, to);
  assert.ok(from > 0 && to > from);
  assert.ok(!/\b(pushVerse|pushReference\w*|pushSelected|openPassage|openStory|broadcast)\s*\(/.test(handler), 'only showSpoken() or a step');
  for (const m of handler.matchAll(/showSpoken\(|stepVerse\(/g)) {
    const before = handler.slice(0, m.index);
    assert.ok(/mayShow\)[^;]*$/.test(before) || before.includes("if (!autoProject || detection.tier !== 'project')"), 'guarded by the tier and the operator\'s switch');
  }
});
