'use strict';

// services/intent.js: what the words around each reference say about it.
// Rejection must be scoped to the reference; ordinary sermon negation is not
// a rejection. Uncertain phrasing may be 'uncertain' (queue-only), never
// 'cited' when it may be a rejection, and never 'rejected' when it is plainly
// a citation.

const test = require('node:test');
const assert = require('node:assert/strict');
const { classify, sentences } = require('../services/intent');

const intents = text => Object.fromEntries(classify(text).refs.map(r => [`${r.book} ${r.chapter}:${r.verse}`, r.intent]));

test('sentences split at ; ! ? and full stops before a capital, not inside "Rev. 1:6" or "3.16"', () => {
  assert.deepEqual(sentences('Rev. 1:6 says so. Then John 3.16; and more!'), ['Rev. 1:6 says so.', 'Then John 3.16;', 'and more!']);
  assert.deepEqual(sentences('Romans chapter eight, verse twenty-eight.'), ['Romans chapter eight, verse twenty-eight.']);
});

test('rejections scoped to the reference', () => {
  assert.deepEqual(intents('It is not Revelation 1:6.'), { 'Revelation 1:6': 'rejected' });
  assert.deepEqual(intents('Malachi 3:8 is not the passage.'), { 'Malachi 3:8': 'rejected' });
  assert.deepEqual(intents('Hebrews 7:3 is also wrong.'), { 'Hebrews 7:3': 'rejected' });
  assert.deepEqual(intents("John 3:16 isn't the right verse."), { 'John 3:16': 'rejected' });
  assert.deepEqual(intents('Romans chapter eight, verse twenty-eight is not the passage.'), { 'Romans 8:28': 'rejected' });
  assert.deepEqual(intents('I am not reading Ephesians 2:8 today, we are reading Ephesians 2:10.'), { 'Ephesians 2:8': 'rejected', 'Ephesians 2:10': 'cited' });
  assert.deepEqual(intents('Rather than John 3:16, look at 1 John 4:9.'), { 'John 3:16': 'rejected', '1 John 4:9': 'cited' });
});

test('corrections: the earlier reference gives way to the replacement', () => {
  assert.deepEqual(intents('Not John 3:16; I mean John 3:17.'), { 'John 3:16': 'rejected', 'John 3:17': 'cited' });
  assert.deepEqual(intents('Turn to John 3:16, sorry, I mean John 3:17.'), { 'John 3:16': 'corrected', 'John 3:17': 'cited' });
  assert.deepEqual(intents('Romans 8:28, or rather Romans 8:29.'), { 'Romans 8:28': 'corrected', 'Romans 8:29': 'cited' });
  assert.deepEqual(intents('John 3:16 is not the passage; today we are using Romans 8:28 instead.'), { 'John 3:16': 'rejected', 'Romans 8:28': 'cited' });
  assert.deepEqual(intents('Turn to John 3:16. No, not John 3:16, I mean John 3:17.'), { 'John 3:16': 'corrected', 'John 3:17': 'cited' });
});

test('ordinary negation near a citation is not a rejection', () => {
  for (const [text, ref] of [
    ['Do not be afraid, for Isaiah 41:10 says I am with you.', 'Isaiah 41:10'],
    ['Fear not, Isaiah 43:1 tells us.', 'Isaiah 43:1'],
    ['We will not leave until we read Psalm 23:1.', 'Psalms 23:1'],
    ['Not by might, nor by power, Zechariah 4:6.', 'Zechariah 4:6'],
    ['John 3:16 is not just a verse; it is the whole gospel.', 'John 3:16'],
    ['Psalm 23:1 is not a verse you forget.', 'Psalms 23:1'],
  ]) assert.equal(intents(text)[ref], 'cited', text);
  assert.deepEqual(intents('Not only John 3:16 but also Romans 5:8.'), { 'John 3:16': 'cited', 'Romans 5:8': 'cited' });
});

test('mentions and doubtful phrasing are kept for the operator, never cited', () => {
  assert.equal(intents('Some people quote Jeremiah 29:11 out of context.')['Jeremiah 29:11'], 'mentioned');
  assert.equal(intents('For example, John 3:16 is often quoted.')['John 3:16'], 'mentioned');
  assert.equal(intents('Remember when we studied Genesis 1:1?')['Genesis 1:1'], 'mentioned');
  assert.deepEqual(intents('Last week we read Romans 8:28; today turn to Romans 12:1.'), { 'Romans 8:28': 'mentioned', 'Romans 12:1': 'cited' });
  assert.equal(intents('I am not saying Romans 8:28 is wrong.')['Romans 8:28'], 'uncertain');
});

test('"that is not the passage" with no reference of its own points at what came before', () => {
  assert.equal(classify('No, sorry, that is not the passage.').anaphoric, 'previous');
  assert.equal(classify('Scratch that.').anaphoric, 'previous');
  assert.equal(classify('That is not correct, and we know it.').anaphoric, 'previous');
  assert.equal(classify('That is the passage we need.').anaphoric, null);
  // with an earlier citation in the same text, that one is corrected instead
  const r = classify('Turn to Malachi 3:8. That is the wrong verse. The correct passage is Revelation 1:6.');
  assert.equal(r.anaphoric, null);
  assert.deepEqual(Object.fromEntries(r.refs.map(x => [x.book + ' ' + x.chapter + ':' + x.verse, x.intent])), { 'Malachi 3:8': 'corrected', 'Revelation 1:6': 'cited' });
});

test('plain citations carry no markers', () => {
  const r = classify('Romans 8:28 and Philippians 4:13.');
  assert.equal(r.markers, false);
  assert.deepEqual(r.refs.map(x => x.intent), ['cited', 'cited']);
});
