// Bible stories → reference suggestions
const test = require('node:test');
const assert = require('node:assert');
const stories = require('../services/stories');
const { getDb } = require('../services/bibleDb');

test('every story points at verses that exist', () => {
  const max = (b, c) => { const r = getDb().prepare('SELECT max_verse m FROM bible_structure WHERE book = ? AND chapter = ?').get(b, c); return r && r.m; };
  for (const s of stories.STORIES) {
    const a = max(s.book, s.chapter), z = max(s.book, s.endChapter);
    assert.ok(a && z, s.ref + ': chapter exists');
    assert.ok(s.verse <= a && s.endVerse <= z, s.ref + ': verses exist');
    assert.ok(s.endChapter > s.chapter || s.endVerse >= s.verse, s.ref + ': ends after it starts');
  }
  assert.ok(stories.STORIES.length >= 120);
});

test('a story being told is recognised', () => {
  const told = {
    'remember when Abraham was told to sacrifice his son Isaac': 'Genesis 22:1–19',
    'Peter walked on the water to go to Jesus': 'Matthew 14:22–33',
    'Jabez prayed that God would enlarge his coast': '1 Chronicles 4:9–10',
    'and Hannah cried unto the Lord and prayed for a son': '1 Samuel 1:9–28',
    'David killed Goliath with a sling and a stone': '1 Samuel 17:1–58',
    'Daniel was thrown into the den of lions': 'Daniel 6:10–23',
    'Zacchaeus climbed the sycamore tree': 'Luke 19:1–10',
    'Paul and Silas prayed and sang at midnight in prison': 'Acts 16:25–34',
    'Noah built the ark before the flood': 'Genesis 6:9–9:17',
  };
  for (const [said, ref] of Object.entries(told)) {
    const m = stories.match(said);
    assert.ok(m.length, said);
    assert.strictEqual(stories.display(m[0]), ref, said);
  }
});

test('a story spanning adjacent caption fragments is recognised only with fresh evidence', () => {
  const current = 'up the mountain to offer him on the altar';
  const context = 'remember Moses? no, remember when Abraham took his son Isaac';
  const match = stories.match(current, context);
  assert.ok(match.some(s => stories.display(s) === 'Genesis 22:1–19'));

  // Old context alone must never create a new story card.
  assert.deepStrictEqual(stories.match('and then they continued their journey', context), []);
});

test('ordinary preaching does not suggest a story', () => {
  for (const t of ['God created you for a purpose in this world', 'Jesus is the living water walk with him daily', 'you must be born again says Jesus',
    'the Lord is my rock in this house', 'sit at the feet of Jesus this morning', 'God is love and he is patient with us', 'Jesus died on the cross for your sins',
    'let us pray our father in heaven', 'the storm in your life will pass because Jesus is with you', 'your house will be built on the solid rock of Christ',
    'give your offering and God will bless you', 'he is risen indeed hallelujah'])
    assert.deepStrictEqual(stories.match(t), [], t);
});

test('one generic word cannot satisfy two separate story evidence groups', () => {
  for (const said of [
    'the name of the Lord is a strong tower',
    'the tower of the Lord is strong',
    'we are in a strong tower',
    'the tower is our strong refuge',
  ]) assert.ok(!stories.match(said).some(s => s.title === 'The tower of Babel'), said);
});

test('the Tower of Babel needs distinct tower and language-event evidence', () => {
  const matched = stories.match('the people built a tower and their languages were confused');
  assert.ok(matched.some(s => s.title === 'The tower of Babel'));
});

// ── v1.12.2: events described the way people describe them ──
const refs = list => list.map(stories.display);
const EVENTS = {
  'feeding of the five thousand': 'John 6:1–14',
  'Jesus testing Philip about feeding the multitude': 'John 6:1–14',
  'Jesus calming the storm': 'Mark 4:35–41',
  'the prodigal son': 'Luke 15:11–32',
  'the woman with the issue of blood': 'Mark 5:25–34',
  'David and Goliath': '1 Samuel 17:1–58',
  'Elijah and the prophets of Baal': '1 Kings 18:20–40',
  "Paul's conversion": 'Acts 9:1–19',
  'the resurrection of Lazarus': 'John 11:1–44',
  'the temptation of Jesus': 'Matthew 4:1–11',
};
test('an event described by name is found as its whole passage', () => {
  for (const [said, ref] of Object.entries(EVENTS)) assert.strictEqual(refs(stories.search(said))[0], ref, said);
});

test('the same events are recognised as they are told in a sermon', () => {
  const told = {
    'when Jesus was testing his disciples where can we get bread': 'John 6:1–14',
    'he said to Philip where shall we buy bread that these may eat': 'John 6:1–14',
    'the disciples were in the boat and the waves were beating and he was asleep on a pillow': 'Mark 4:35–41',
    'he wasted everything in a far country and the son came back to his father': 'Luke 15:11–32',
    'she said if I may touch the hem of his garment I shall be whole': 'Mark 5:25–34',
    'David went out to face the giant with five smooth stones': '1 Samuel 17:1–58',
    'Elijah called fire down from heaven upon the sacrifice': '1 Kings 18:20–40',
    'Saul was on the road to Damascus when a light shone': 'Acts 9:1–19',
    'Jesus stood at the tomb and said Lazarus come forth': 'John 11:1–44',
    'after he fasted forty days the devil said turn these stones into bread': 'Matthew 4:1–11',
  };
  for (const [said, ref] of Object.entries(told)) assert.ok(refs(stories.match(said)).includes(ref), said + ' → ' + refs(stories.match(said)));
});

test('events that resemble each other are kept apart', () => {
  const only = (said, want, never) => { const got = refs(stories.match(said)); assert.ok(got.includes(want), said + ' → ' + got); assert.ok(!got.includes(never), said + ' → ' + got); };
  only('Jesus fed the four thousand with seven loaves', 'Matthew 15:29–39', 'John 6:1–14');
  only('he fed the five thousand with five loaves and two fish', 'John 6:1–14', 'Matthew 15:29–39');
  only('Lazarus the beggar lay at the gate of the rich man', 'Luke 16:19–31', 'John 11:1–44');
  only('the raising of Lazarus from the dead', 'John 11:1–44', 'Matthew 28:1–10');
  only('Jonah was asleep in the ship when the storm came', 'Jonah 1:17–2:10', 'Mark 4:35–41');
  assert.deepStrictEqual(refs(stories.match('Satan tempted Eve in the garden with the fruit of the tree')), ['Genesis 3:1–24']);
  // genuinely either: both are offered
  assert.deepStrictEqual(refs(stories.match('Jesus had compassion and fed the multitude')).sort(), ['John 6:1–14', 'Matthew 15:29–39']);
});

test('parallel accounts named on a story exist', () => {
  const max = getDb().prepare('SELECT max_verse m FROM bible_structure WHERE book = ? AND chapter = ?');
  for (const s of stories.STORIES) for (const p of s.parallels) {
    const m = p.match(/^(.+) (\d+):(\d+)–(\d+)$/);
    assert.ok(m, p);
    assert.ok(+m[3] <= +m[4] && +m[4] <= max.get(m[1], +m[2]).m, p);
  }
});
