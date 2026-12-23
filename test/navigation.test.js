const test = require('node:test');
const assert = require('node:assert');
const nav = require('../services/navigation');

test('next / previous verse crosses chapters and books', () => {
  assert.deepStrictEqual(nav.step({ book: 'Romans', chapter: 8, verse: 28 }, 'next'), { book: 'Romans', chapter: 8, verse: 29 });
  assert.deepStrictEqual(nav.step({ book: 'Romans', chapter: 8, verse: 28, verseEnd: 30 }, 'next'), { book: 'Romans', chapter: 8, verse: 31 });
  assert.deepStrictEqual(nav.step({ book: 'Romans', chapter: 8, verse: 39 }, 'next'), { book: 'Romans', chapter: 9, verse: 1 });
  assert.deepStrictEqual(nav.step({ book: 'Romans', chapter: 8, verse: 1 }, 'prev'), { book: 'Romans', chapter: 7, verse: 25 });
  assert.deepStrictEqual(nav.step({ book: 'Malachi', chapter: 4, verse: 6 }, 'next'), { book: 'Matthew', chapter: 1, verse: 1 });
  assert.strictEqual(nav.step({ book: 'Genesis', chapter: 1, verse: 1 }, 'prev'), null);
  assert.strictEqual(nav.step({ book: 'Revelation', chapter: 22, verse: 21 }, 'next'), null);
});

test('next / previous chapter', () => {
  assert.deepStrictEqual(nav.step({ book: 'Esther', chapter: 8, verse: 9 }, 'next', 'chapter'), { book: 'Esther', chapter: 9, verse: 1 });
  assert.deepStrictEqual(nav.step({ book: 'Exodus', chapter: 1, verse: 5 }, 'prev', 'chapter'), { book: 'Genesis', chapter: 50, verse: 1 });
});

test('the preacher\'s cues are understood', () => {
  const kind = t => { const c = nav.cue(t); return c && (c.kind === 'step' ? c.dir + ' ' + c.unit : 'goto ' + (c.chapter ? c.chapter + ':' : '') + c.verse + (c.verseEnd ? '-' + c.verseEnd : '')); };
  assert.strictEqual(kind('let us go to the next verse'), 'next verse');
  assert.strictEqual(kind('take it back'), 'prev verse');
  assert.strictEqual(kind('can you take us back'), 'prev verse');
  assert.strictEqual(kind('the previous verse please'), 'prev verse');
  assert.strictEqual(kind('go to the next chapter'), 'next chapter');
  assert.strictEqual(kind('previous chapter'), 'prev chapter');
  assert.strictEqual(kind('go back one chapter'), 'prev chapter');
  assert.strictEqual(kind('take us to the next chapter'), 'next chapter');
  assert.strictEqual(kind('look at verse seventeen'), 'goto 17');
  assert.strictEqual(kind('verses 17 to 19'), 'goto 17-19');
  assert.strictEqual(kind('chapter five verse three'), 'goto 5:3');
  assert.strictEqual(kind('the universe declares his glory'), null);
  assert.strictEqual(kind('what is the next step for this church'), null);
});

test('a cue resolves against the verse on screen, never past the chapter', () => {
  const here = { book: 'Romans', chapter: 8, verse: 1 };
  assert.deepStrictEqual(nav.resolve(nav.cue('verse 17'), here), { book: 'Romans', chapter: 8, verse: 17 });
  assert.deepStrictEqual(nav.resolve(nav.cue('verses 38 to 45'), here), { book: 'Romans', chapter: 8, verse: 38, verseEnd: 39 });
  assert.strictEqual(nav.resolve(nav.cue('verse 99'), here), null);
  assert.strictEqual(nav.resolve(nav.cue('next verse'), null), null);
});

test('local translation navigation keeps missing verse numbers visible and respects explicit ranges', () => {
  const { getDb } = require('../services/bibleDb');
  const db = getDb();
  db.prepare("DELETE FROM verses WHERE translation = 'ZZPTNV'").run();
  const insert = db.prepare(`
    INSERT INTO verses (translation, book, book_num, chapter, verse, verse_end, text, source)
    VALUES ('ZZPTNV', ?, ?, ?, ?, ?, 'fixture', 'zip-import')
  `);
  try {
    insert.run('Luke', 42, 1, 1, 0);
    insert.run('Luke', 42, 1, 5, 0);
    insert.run('Luke', 42, 1, 6, 8);
    insert.run('Luke', 42, 3, 1, 0);
    insert.run('Luke', 42, 3, 3, 0);
    insert.run('Acts', 44, 1, 1, 0);

    // Missing 2–4 are not silently skipped: the application can show its
    // missing-translation fallback/notice for the exact reference.
    assert.deepStrictEqual(
      nav.step({ book: 'Luke', chapter: 1, verse: 1 }, 'next', 'verse', 'ZZPTNV'),
      { book: 'Luke', chapter: 1, verse: 2 }
    );
    assert.deepStrictEqual(
      nav.step({ book: 'Luke', chapter: 1, verse: 5 }, 'prev', 'verse', 'ZZPTNV'),
      { book: 'Luke', chapter: 1, verse: 4 }
    );

    // Explicit source range 6–8 is navigated as one stored paragraph.
    assert.deepStrictEqual(
      nav.step({ book: 'Luke', chapter: 1, verse: 6, verseEnd: 8 }, 'next', 'verse', 'ZZPTNV'),
      { book: 'Luke', chapter: 3, verse: 1 }
    );
    assert.deepStrictEqual(
      nav.step({ book: 'Luke', chapter: 3, verse: 1 }, 'prev', 'verse', 'ZZPTNV'),
      { book: 'Luke', chapter: 1, verse: 8 }
    );
    assert.deepStrictEqual(
      nav.step({ book: 'Luke', chapter: 3, verse: 3 }, 'prev', 'verse', 'ZZPTNV'),
      { book: 'Luke', chapter: 3, verse: 2 }
    );
    assert.deepStrictEqual(
      nav.step({ book: 'Luke', chapter: 1, verse: 1 }, 'next', 'chapter', 'ZZPTNV'),
      { book: 'Luke', chapter: 3, verse: 1 }
    );
    assert.deepStrictEqual(
      nav.step({ book: 'Luke', chapter: 3, verse: 3 }, 'next', 'verse', 'ZZPTNV'),
      { book: 'Acts', chapter: 1, verse: 1 }
    );
    assert.deepStrictEqual(
      nav.resolve({ kind: 'step', dir: 'next', unit: 'verse' },
        { book: 'Luke', chapter: 1, verse: 1, translation: 'ZZPTNV' }),
      { book: 'Luke', chapter: 1, verse: 2 }
    );

    // Existing KJV navigation remains canonical when no local translation is supplied.
    assert.deepStrictEqual(
      nav.step({ book: 'Luke', chapter: 1, verse: 1 }, 'next'),
      { book: 'Luke', chapter: 1, verse: 2 }
    );
  } finally {
    db.prepare("DELETE FROM verses WHERE translation = 'ZZPTNV'").run();
  }
});

// ── v1.12 spoken navigation (anchored cues, repeat, interim deferral) ──
const label = t => {
  const c = nav.cue(t);
  if (!c) return null;
  if (c.kind === 'step') return c.dir + ' ' + c.unit;
  if (c.kind === 'goto') return 'goto ' + (c.chapter ? c.chapter + ':' : '') + c.verse + (c.verseEnd ? '-' + c.verseEnd : '');
  return c.kind;
};

test('natural next-verse variations are recognised without stealing sermon phrases', () => {
  [
    'next', 'Next.', 'the next', 'the next one', 'okay next', 'and the next one',
    'go on', 'go ahead', 'carry on', 'continue', 'proceed', 'keep going',
    'keep reading', 'read on', 'let us proceed', "let's proceed",
    "let's move on", "let's proceed to the next verse", 'move forward to next verse',
    'advance to the next verse', 'what is the next verse?', 'next verse', 'take us to the next verse',
    'read the next verse', 'move to the next verse', 'verse after that'
  ].forEach(text => assert.strictEqual(label(text), 'next verse', text));
  assert.strictEqual(nav.cue('next').deferInterim, true, 'a bare "next" waits for the end of the sentence');
  assert.strictEqual(nav.cue('next verse').deferInterim, undefined);
});

test('previous-verse variations', () => {
  ['previous verse', 'the previous verse please', 'take it back', 'take us back', 'can you take us back', 'go back one verse', 'back one', 'the verse before that',
    'read the previous verse', "let's read the previous verse", 'take us to the previous verse', 'go to the previous verse']
    .forEach(text => assert.strictEqual(label(text), 'prev verse', text));
});

test('specific verse instructions accept natural word order, ordinals and ranges', () => {
  assert.strictEqual(label('go to verse 17'), 'goto 17');
  assert.strictEqual(label('go to verse seventeen'), 'goto 17');
  assert.strictEqual(label('take me to the 17th verse'), 'goto 17');
  assert.strictEqual(label('take me to the seventeenth verse'), 'goto 17');
  assert.strictEqual(label('take us to the seventeenth verse'), 'goto 17');
  assert.strictEqual(label('go to 17'), 'goto 17');
  assert.strictEqual(nav.cue('go to 17').deferInterim, true);
  assert.strictEqual(label('verses twenty one to twenty three'), 'goto 21-23');
  assert.strictEqual(label('verses twenty-one to twenty-three'), 'goto 21-23', 'hyphenated numbers from captions');
  assert.strictEqual(label('verses 17 through 19'), 'goto 17-19');
  assert.strictEqual(label('we will go to 17 different churches this year'), null, 'a number-only destination must end the sentence');
});

test('repeat cues re-show the current passage instead of stepping backwards', () => {
  ['read that again', 'repeat that', 'show it again', 'show that again', 'read it again please', 'repeat the verse', 'can you repeat that']
    .forEach(text => assert.strictEqual(label(text), 'repeat', text));
  const here = { book: 'Romans', chapter: 8, verse: 28, verseEnd: 30 };
  assert.deepStrictEqual(nav.resolve(nav.cue('read that again'), here), { book: 'Romans', chapter: 8, verse: 28, verseEnd: 30 });
  assert.deepStrictEqual(nav.resolve(nav.cue('repeat that'), { book: 'John', chapter: 3, verse: 16 }), { book: 'John', chapter: 3, verse: 16 });
  assert.strictEqual(nav.resolve(nav.cue('read that again'), null), null, 'nothing on screen: nothing to repeat');
  assert.strictEqual(nav.cue('read that again').deferInterim, true);
});

test('next and previous chapter, in natural phrasing, keep book boundaries', () => {
  ['next chapter', 'the next chapter', 'go to the next chapter', 'take us to the next chapter'].forEach(t => assert.strictEqual(label(t), 'next chapter', t));
  ['previous chapter', 'go back one chapter', 'the chapter before that'].forEach(t => assert.strictEqual(label(t), 'prev chapter', t));
  assert.deepStrictEqual(nav.resolve(nav.cue('next chapter'), { book: 'Malachi', chapter: 4, verse: 2 }), { book: 'Matthew', chapter: 1, verse: 1 });
  assert.deepStrictEqual(nav.resolve(nav.cue('previous chapter'), { book: 'Exodus', chapter: 1, verse: 5 }), { book: 'Genesis', chapter: 50, verse: 1 });
  assert.strictEqual(nav.resolve(nav.cue('next chapter'), { book: 'Revelation', chapter: 22, verse: 1 }), null);
});

test('punctuation, an amen or a form of address before the command', () => {
  assert.strictEqual(label('alright church let us go to the next verse'), 'next verse');
  assert.strictEqual(label('Okay, next verse.'), 'next verse');
  assert.strictEqual(label('Amen. Next verse.'), 'next verse');
  assert.strictEqual(label('Church, read that again.'), 'repeat');
  assert.strictEqual(label('Saints, take it back.'), 'prev verse');
  assert.strictEqual(label('So, let us continue.'), 'next verse');
  assert.strictEqual(label('Brethren, go to verse 17.'), 'goto 17');
  assert.strictEqual(label('God is good. Next.'), 'next verse');
  assert.strictEqual(label('Church, the next point is important.'), null);
  assert.strictEqual(label('Amen. We will continue next week.'), null);
});

test('ordinary preaching never moves the screen', () => {
  [
    'next point', 'the next point is important', 'next week', 'we will continue next week',
    'the next generation', 'next subject', 'we need the next chapter of the project', 'the next chapter of your life begins today',
    'continue the discussion', 'move on to the next topic', 'the work must go on', 'we need to go on', 'go ahead and greet your neighbour',
    'the next verse is important', 'he referenced the previous verse', 'again', 'repeat', 'say it again church',
    'God will take you back to your place of blessing', 'you cannot go back to Egypt', 'let us continue in prayer',
    'proceed with caution in your marriage', 'the universe declares his glory', 'what is the next step for this church',
    'I read that book again last year', 'he showed it again and again'
  ].forEach(text => assert.strictEqual(nav.cue(text), null, text));
});

test('an edition named with the cue keeps working: "read the next verse in the NKJV"', () => {
  assert.strictEqual(nav.cue('Read the next verse in the YLT.'), null, 'without the parser\'s edition, the anchored cue does not match');
  assert.strictEqual(nav.cue('Read the next verse in the YLT.', { edition: true }).dir, 'next');
  assert.strictEqual(nav.cue('Read that again in the Passion Translation', { edition: true }).kind, 'repeat');
  assert.strictEqual(nav.cue('Let us go to the previous chapter from the King James', { edition: true }).unit, 'chapter');
  assert.strictEqual(nav.cue('the next generation in the church', { edition: true }), null, 'ordinary words stay ordinary');
});

test('cues on a partial translation still follow its stored chapters', () => {
  const { getDb } = require('../services/bibleDb');
  const db = getDb();
  db.prepare("DELETE FROM verses WHERE translation = 'ZZPTNC'").run();
  const insert = db.prepare("INSERT INTO verses (translation, book, book_num, chapter, verse, verse_end, text, source) VALUES ('ZZPTNC', ?, ?, ?, ?, 0, 'fixture', 'zip-import')");
  try {
    insert.run('Luke', 42, 1, 1); insert.run('Luke', 42, 1, 2); insert.run('Luke', 42, 3, 1);
    const here = { book: 'Luke', chapter: 1, verse: 2, translation: 'ZZPTNC' };
    assert.deepStrictEqual(nav.resolve(nav.cue('go on'), here), { book: 'Luke', chapter: 3, verse: 1 }, 'skips the chapter the edition does not have');
    assert.deepStrictEqual(nav.resolve(nav.cue('next chapter'), here), { book: 'Luke', chapter: 3, verse: 1 });
    assert.deepStrictEqual(nav.resolve(nav.cue('read that again'), here), { book: 'Luke', chapter: 1, verse: 2 });
  } finally {
    db.prepare("DELETE FROM verses WHERE translation = 'ZZPTNC'").run();
  }
});

// ── v1.12.2: commands said in one breath with the reading ──
test('a command at the end of what was read is heard, without punctuation', () => {
  assert.strictEqual(label('should not perish but have everlasting life next verse'), 'next verse');
  assert.strictEqual(label('for God so loved the world move to the next verse'), 'next verse');
  assert.strictEqual(label('the power of God unto salvation previous verse please'), 'prev verse');
  assert.strictEqual(label('and that is the end of it go to the next chapter'), 'next chapter');
  assert.strictEqual(label('I want us to go to the next verse'), 'next verse');
  assert.strictEqual(label('go forward'), 'next verse');
  assert.strictEqual(label('previous'), 'prev verse');
  assert.strictEqual(label('go back'), 'prev verse');
  assert.strictEqual(label('jump to verse 8'), 'goto 8');
});
test('talking about a verse is not a command', () => {
  for (const t of ['as we will see in the next verse', 'before we go to the next verse', 'we will go to the next verse', 'do not go to the next verse yet',
    'he was talking about the previous verse', 'everlasting life next verse for God sent not his son', 'not verse 8', 'and in the next chapter'])
    assert.strictEqual(nav.cue(t), null, t);
});
test('wording with other meanings waits for the end of the sentence, or for the operator', () => {
  for (const t of ['go back', 'go forward', 'previous', 'next', 'and the next verse']) assert.strictEqual(nav.cue(t).deferInterim, true, t);
  for (const t of ['go ahead', 'continue', 'move on', 'carry on']) assert.strictEqual(nav.cue(t).soft, true, t);
  for (const t of ['next verse', 'read on', 'go back one verse', 'move to the next verse']) assert.ok(!nav.cue(t).soft, t);
});
test('the same command said twice in one long sentence counts twice', () => {
  const next = nav.cue('next verse');
  assert.strictEqual(nav.count('next verse', next), 1);
  assert.strictEqual(nav.count('next verse for God sent not his Son next verse', next), 2);
  assert.strictEqual(nav.count('next verse next verse next verse', next), 3);
  assert.strictEqual(nav.count('as we saw in the next verse he is faithful move to the next verse', next), 1, 'talk is not counted');
  assert.strictEqual(nav.count('previous verse next verse previous verse', nav.cue('previous verse'), true), 1);
  assert.strictEqual(nav.count('previous verse for God so loved next verse', next), 1);
});

test('a number that could still become another verse of the chapter is not final', () => {
  for (const [n, grows] of [[2, true], [3, true], [8, true], [20, true], [30, true], [28, false], [31, false], [39, false], [16, false]])
    assert.strictEqual(nav.mayGrow(n, 'Romans', 8), grows, String(n));
  assert.strictEqual(nav.mayGrow(4, 'Psalms', 23), false, 'a psalm of six verses');
});
