const test = require('node:test'), assert = require('node:assert');
const { closestBooks } = require('../services/validation');

test('a misspelt book name brings up the book it most likely meant', () => {
  for (const [typed, book] of [['jhon', 'John'], ['pslam', 'Psalms'], ['phillipians', 'Philippians'], ['revalation', 'Revelation'], ['mathew', 'Matthew'], ['1 jhon', '1 John'], ['gensis', 'Genesis']]) {
    assert.deepStrictEqual(closestBooks(typed), [book], typed);
  }
});
test('nothing is offered when the word is not close to any book', () => {
  for (const typed of ['xyzzy', 'chair', 'ab', '', null, 'x'.repeat(5000)]) assert.deepStrictEqual(closestBooks(typed), []);
});
