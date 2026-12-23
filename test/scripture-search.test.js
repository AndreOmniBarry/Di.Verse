// The operator's search box (services/scriptureSearch.js): however a passage
// is typed. Runs on the four seed editions, offline.
const test = require('node:test');
const assert = require('node:assert');
const search = require('../services/scriptureSearch');

test.before(() => search.ready('KJV'));
const first = async (q, t = 'KJV') => (await search.search(q, t)).results[0];
const finds = async (cases, how) => {
  for (const [q, want] of Object.entries(cases)) {
    const r = await first(q);
    assert.strictEqual(r && r.reference, want, q);
    if (how) assert.strictEqual(r.how, how, q);
  }
};

test('John 9:4 from the words the owner typed', async () => {
  const a = await search.search('I must do the works of him that sent me while it is day.', 'KJV');
  assert.strictEqual(a.best, 'John 9:4');
  const [r] = a.results;
  assert.strictEqual(r.translation, 'KJV');
  assert.match(r.text, /^I must work the works of him that sent me/);
  assert.ok(r.score >= 90 && r.score <= 100, String(r.score));
  assert.ok(r.excerpt.length > 10);
});

test('complete and partial quotations', async () => finds({
  'the LORD is my shepherd; I shall not want': 'Psalms 23:1',
  'works of him that sent me': 'John 9:4',
  'the night cometh when no man can work': 'John 9:4',
  'be still and know': 'Psalms 46:10',
  'no weapon formed against you shall prosper': 'Isaiah 54:17',
  'greater is he that is in me': '1 John 4:4',
}));

test('misspelt and misheard words', async () => finds({
  'all things work togther for good': 'Romans 8:28',
  'the lord is my shepard i shall not want': 'Psalms 23:1',
  'they that wait on the lord will renew there strenth': 'Isaiah 40:31',
  'in the begining was the word': 'John 1:1',
}));

test('paraphrases', async () => finds({
  'god loved the world so much he gave his son': 'John 3:16',
  'you will know the truth and the truth will make you free': 'John 8:32',
  'trust in the lord with all your heart and lean not on your own understanding': 'Proverbs 3:5',
  'isaac sowed in the land and got a hundredfold': 'Genesis 26:12',
}));

test('Bible events come back as their whole passage', async () => {
  await finds({
    'feeding of the five thousand': 'John 6:1–14', 'jesus testing philip about feeding the multitude': 'John 6:1–14',
    'when jesus was testing his disciples where can we get bread': 'John 6:1–14',
    'calming the storm': 'Mark 4:35–41', 'prodigal son': 'Luke 15:11–32', 'woman with the issue of blood': 'Mark 5:25–34',
    'david and goliath': '1 Samuel 17:1–58', 'elijah and the prophets of baal': '1 Kings 18:20–40', "paul's conversion": 'Acts 9:1–19',
    'resurrection of lazarus': 'John 11:1–44', 'temptation of jesus': 'Matthew 4:1–11',
  }, 'story');
  const r = await first('feeding of the five thousand');
  assert.deepStrictEqual([r.story.book, r.story.chapter, r.story.verse, r.story.endChapter, r.story.endVerse], ['John', 6, 1, 6, 14]);
  assert.ok(r.story.parallels.includes('Matthew 14:13–21'));
});

test('references, however written', async () => finds({
  'john chapter 9 verse 4': 'John 9:4', '1 cor 13 4-7': '1 Corinthians 13:4-7', 'Ephesians 3:4': 'Ephesians 3:4', 'jn 3:16': 'John 3:16',
}, 'reference'));

test('several verses typed in one go come back as a range, with all their words', async () => {
  const r = await first('the lord is my shepherd i shall not want he maketh me to lie down in green pastures he restoreth my soul');
  assert.strictEqual(r.reference, 'Psalms 23:1-3');
  assert.strictEqual(r.verseEnd, 3);
  assert.match(r.text, /shepherd.*green pastures.*restoreth my soul/s);
  assert.strictEqual((await first('blessed are the poor in spirit for theirs is the kingdom of heaven blessed are they that mourn for they shall be comforted')).reference, 'Matthew 5:3-4');
});

test('a phrase found in several places names no single best', async () => {
  const a = await search.search('ask and it shall be given', 'KJV');
  assert.deepStrictEqual(a.results.map(r => r.reference), ['Matthew 7:7', 'Luke 11:9']);
  assert.strictEqual(a.best, null);
});

test('nothing in the Bible: nothing offered', async () => {
  for (const q of ['asdf qwer zxcv', 'kelechi bought tomatoes from the market']) assert.deepStrictEqual((await search.search(q, 'KJV')).results, [], q);
});

test('the wording returned is the selected edition\'s own, never another under its name', async () => {
  await search.ready('ASV');
  const r = await first('I must do the works of him that sent me while it is day', 'ASV');
  assert.strictEqual(r.reference, 'John 9:4');
  assert.strictEqual(r.translation, 'ASV');
  assert.match(r.text, /^We must work the works of him that sent me/);
  // an edition without the verse: KJV, labelled KJV
  const none = await first('I must do the works of him that sent me while it is day', 'NOTHERE');
  assert.strictEqual(none.translation, 'KJV');
});
