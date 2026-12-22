// Bible stories → where they are. "Remember Abraham sacrificing Isaac?" →
// Genesis 22:1–19, offered to the operator (never put up on its own) to show
// as a reference for note-takers or to open as a passage when the preacher
// goes there. Data: services/stories-data.js.
const { words } = require('./quoteMatch');
const DATA = require('./stories-data');

const REF = /^(.+?) (\d+):(\d+)(?:-(?:(\d+):)?(\d+))?$/;

// The words of a title or a question that say which story is meant
const PLAIN = new Set(words('the a an of and in on at to for by with from his her him he she was is it that when where how who what did do does about story parable passage scripture bible verse verses chapter jesus lord god'));
function telling(text) { return [...new Set(words(text).filter(w => !PLAIN.has(w)))]; }

// Each alternative becomes a list of word stems; several = a phrase, in order
const STORIES = DATA.map(s => {
  const m = s.ref.match(REF);
  return {
    title: s.title, ref: s.ref,
    book: m[1], chapter: +m[2], verse: +m[3], endChapter: m[4] ? +m[4] : +m[2], endVerse: m[5] ? +m[5] : +m[3],
    ways: [s.keys, ...(s.or || [])].map(keys => keys.map(g => g.map(alt => words(alt)))),
    not: (s.not || []).map(alt => words(alt)),
    parallels: (s.parallels || []).map(r => r.replace('-', '–')),
    titleWords: telling(s.title),
  };
});

function phraseMatches(seq, phrase) {
  const hits = [];
  if (!phrase.length) return hits;
  if (phrase.length === 1) {
    for (let i = 0; i < seq.length; i++) if (seq[i] === phrase[0]) hits.push([i, i + 1]);
    return hits;
  }
  outer: for (let i = 0; i + phrase.length <= seq.length; i++) {
    for (let j = 0; j < phrase.length; j++) if (seq[i + j] !== phrase[j]) continue outer;
    hits.push([i, i + phrase.length]);
  }
  return hits;
}

// One way of telling the story: every group evidenced by words of its own (a
// span cannot satisfy two groups) and at least one of them in the words from
// `from` on. Returns how many words that evidence is, or 0.
function evidence(seq, groups, from) {
  const options = groups.map(group => group.flatMap(phrase => phraseMatches(seq, phrase))
    .sort((a, b) => (b[1] - b[0]) - (a[1] - a[0])));
  if (options.some(list => !list.length)) return 0;
  options.sort((a, b) => a.length - b.length);
  const used = [];
  function assign(depth) {
    if (depth === options.length) return used.some(span => span[1] > from);
    for (const span of options[depth]) {
      if (used.some(other => span[0] < other[1] && other[0] < span[1])) continue;
      used.push(span);
      if (assign(depth + 1)) return true;
      used.pop();
    }
    return false;
  }
  return assign(0) ? used.reduce((n, span) => n + span[1] - span[0], 0) + used.length : 0;
}

// Every story evidenced in `seq`, strongest evidence first
function told(seq, from) {
  const out = [];
  for (const s of STORIES) {
    if (s.not.some(phrase => phraseMatches(seq, phrase).length)) continue;
    const hits = Math.max(...s.ways.map(groups => evidence(seq, groups, from)));
    if (hits) out.push({ ...s, hits });
  }
  return out.sort((a, b) => b.hits - a.hits);
}

// Stories being told in `text`, best first. Two when both really fit.
function match(text, context = '') {
  const current = words(text);
  // Keep only a short tail of the previous caption window. It may complete
  // who/what the preacher is talking about, but cannot independently emit a
  // card: at least one of the distinct evidence groups must be present in the
  // current fragment.
  const priorTail = words(context).slice(-18);
  const seq = priorTail.concat(current);
  if (seq.length < 3) return [];
  return told(seq, priorTail.length).slice(0, 2);
}

// The operator typed a description: "feeding of the five thousand",
// "resurrection of Lazarus". Besides the evidence above, a title they nearly
// typed counts. score is 0-100: how much of what was typed the story explains.
function search(text) {
  const seq = words(text), typed = telling(text);
  if (!typed.length) return [];
  const byTitle = new Map(told(seq, 0).map(s => [s.title, { ...s, score: 84 }]));
  for (const s of STORIES) {
    const shared = typed.filter(w => s.titleWords.includes(w)).length;
    if (!shared || s.not.some(phrase => phraseMatches(seq, phrase).length)) continue;
    const ofTyped = shared / typed.length, ofTitle = shared / s.titleWords.length;
    const evidenced = byTitle.get(s.title);
    if (evidenced) evidenced.score = Math.round(84 + 14 * (ofTyped + ofTitle) / 2);
    else if (ofTyped >= 0.6 && (ofTitle >= 0.6 || (shared >= 2 && ofTyped === 1))) byTitle.set(s.title, { ...s, hits: shared, score: Math.round(60 + 30 * ofTyped * ofTitle) });
  }
  return [...byTitle.values()].sort((a, b) => b.score - a.score || b.hits - a.hits).slice(0, 3);
}

// The same story isn't offered again for 3 minutes (it's still being told)
const offered = new Map();
function fresh(list) {
  const now = Date.now();
  return list.filter(s => { const t = offered.get(s.title); if (t && now - t < 180000) return false; offered.set(s.title, now); return true; });
}

// How it's written on screen: "Genesis 22:1–19", "Genesis 6:9–9:17"
function display(s) {
  if (s.endChapter !== s.chapter) return `${s.book} ${s.chapter}:${s.verse}–${s.endChapter}:${s.endVerse}`;
  return s.endVerse !== s.verse ? `${s.book} ${s.chapter}:${s.verse}–${s.endVerse}` : `${s.book} ${s.chapter}:${s.verse}`;
}

module.exports = { match, search, fresh, display, STORIES, _reset: () => offered.clear() };
