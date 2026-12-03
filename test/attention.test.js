const test = require('node:test');
const assert = require('node:assert/strict');
const attention = require('../services/attention');

test.beforeEach(() => attention._reset());

test('speech-time ordering rejects an older result that returns late', () => {
  assert.equal(attention.observe(1000), true);
  assert.equal(attention.observe(1200), true);
  assert.equal(attention.observe(1100), false);
  assert.equal(attention.isCurrent(1100), false);
  assert.equal(attention.isCurrent(1200), true);
});

test('a late book result cannot overwrite a newer pending book', () => {
  assert.equal(attention.observe(1000), true);
  assert.equal(attention.noteBook('Romans', 1000), true);
  assert.equal(attention.observe(1200), true);
  assert.equal(attention.noteBook('Hebrews', 1200), true);

  // This response was heard first, but finished last.
  assert.equal(attention.noteBook('Genesis', 1100), false);
  assert.equal(attention.pendingBook(1200), 'Hebrews');
  assert.equal(attention.pendingBook(1100), null);
});

test('a late number phrase cannot consume a newer book memory', () => {
  attention.observe(1000);
  attention.noteBook('Romans', 1000);
  attention.observe(1200);
  attention.noteBook('Hebrews', 1200);

  assert.equal(attention.clearBook(1100), false);
  assert.equal(attention.pendingBook(1200), 'Hebrews');
  assert.equal(attention.clearBook(1200), true);
  assert.equal(attention.pendingBook(1200), null);
});

test('older invalid-reference candidates cannot replace or complete newer candidates', () => {
  attention.observe(1000);
  assert.equal(attention.noteCandidates([{ book: 'Isaiah', chapter: 59, verse: 19 }], 1000), true);
  attention.observe(1200);
  assert.equal(attention.noteCandidates([{ book: 'Jeremiah', chapter: 29, verse: 11 }], 1200), true);

  assert.equal(attention.noteCandidates([{ book: 'Isaiah', chapter: 59, verse: 9 }], 1100), false);
  assert.deepEqual(attention.pending(1200), [{ book: 'Jeremiah', chapter: 29, verse: 11 }]);
  assert.equal(attention.completes([{ book: 'Isaiah', chapter: 59, verse: 19 }], 1100), null);
  assert.deepEqual(attention.pending(1200), [{ book: 'Jeremiah', chapter: 29, verse: 11 }]);
  assert.deepEqual(attention.completes([{ book: 'Jeremiah', chapter: 29, verse: 11 }], 1200),
    { book: 'Jeremiah', chapter: 29, verse: 11 });
  assert.deepEqual(attention.pending(1200), []);
});

test('expired book and candidate context is not reused', () => {
  attention.observe(1000);
  attention.noteBook('Romans', 1000);
  assert.equal(attention.pendingBook(21000), null);

  attention.noteCandidates([{ book: 'Isaiah', chapter: 59, verse: 19 }], 1000);
  assert.deepEqual(attention.pending(31001), []);
  assert.equal(attention.completes([{ book: 'Isaiah', chapter: 59, verse: 19 }], 31001), null);
});

test('heardAt accepts a plausible client clock and normalises invalid or skewed values', () => {
  assert.equal(attention.normaliseHeardAt(9500, 10000), 9500);
  assert.equal(attention.normaliseHeardAt(undefined, 10000), 10000);
  assert.equal(attention.normaliseHeardAt('not-a-time', 10000), 10000);
  assert.equal(attention.normaliseHeardAt(10000 + 6 * 60 * 1000, 10000), 10000);
});
