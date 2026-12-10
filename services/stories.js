// Bible stories → where they are. "Remember Abraham sacrificing Isaac?" →
// Genesis 22:1–19, offered to the operator (never put up on its own) to show
// as a reference for note-takers or to open as a passage when the preacher
// goes there. Data: services/stories-data.js.
const { words } = require('./quoteMatch');
const DATA = require('./stories-data');

const REF = /^(.+?) (\d+):(\d+)(?:-(?:(\d+):)?(\d+))?$/;

// Each alternative becomes a list of word stems; several = a phrase, in order
const STORIES = DATA.map(s => {
  const m = s.ref.match(REF);
  return {
    title: s.title, ref: s.ref,
    book: m[1], chapter: +m[2], verse: +m[3], endChapter: m[4] ? +m[4] : +m[2], endVerse: m[5] ? +m[5] : +m[3],
    groups: s.keys.map(g => g.map(alt => words(alt))),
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

// Evidence spans cannot be reused to satisfy different required groups.
function matchGroups(seq, groups) {
  const options = groups.map(group => group.flatMap(phrase => phraseMatches(seq, phrase))
    .sort((a, b) => (a[1] - a[0]) - (b[1] - b[0])));
  if (options.some(list => !list.length)) return null;
  const order = options.map(list => ({ list })).sort((a, b) => a.list.length - b.list.length);
  const used = [];
  function assign(depth) {
    if (depth === order.length) return true;
    for (const span of order[depth].list) {
      if (used.some(other => span[0] < other[1] && other[0] < span[1])) continue;
      used.push(span);
      if (assign(depth + 1)) return true;
      used.pop();
    }
    return false;
  }
  if (!assign(0)) return null;
  return { hits: used.length };
}

// Stories whose distinct word groups are all evidenced in `text`, best first
function match(text, context = '') {
  const current = words(text);
  const prior = words(context);
  // Keep only a short tail of the previous caption window. It may complete
  // who/what the preacher is talking about, but cannot independently emit a
  // card: at least one of the distinct evidence groups must be present in the
  // current fragment.
  const priorTail = prior.slice(-18);
  const seq = priorTail.concat(current);
  if (seq.length < 3) return [];
  const currentOffset = priorTail.length;
  const out = [];
  for (const s of STORIES) {
    const options = s.groups.map(group => group.flatMap(phrase => phraseMatches(seq, phrase))
      .sort((a, b) => (a[1] - a[0]) - (b[1] - b[0])));
    if (options.some(list => !list.length)) continue;
    const order = options.map((list, index) => ({ list, index }))
      .sort((a, b) => a.list.length - b.list.length);
    const used = [], selected = [];
    function assign(depth) {
      if (depth === order.length) return selected.some(span => span[1] > currentOffset);
      const item = order[depth];
      for (const span of item.list) {
        if (used.some(other => span[0] < other[1] && other[0] < span[1])) continue;
        used.push(span); selected.push(span);
        if (assign(depth + 1)) return true;
        selected.pop(); used.pop();
      }
      return false;
    }
    if (assign(0)) out.push({ ...s, hits: selected.length });
  }
  return out.sort((a, b) => b.groups.length - a.groups.length || b.hits - a.hits).slice(0, 2);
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

module.exports = { match, fresh, display, STORIES, _reset: () => offered.clear() };
