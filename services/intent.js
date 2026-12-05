// What the preacher is doing with each reference said: citing it, rejecting
// it, correcting it to another, or mentioning it in passing. Deterministic and
// local: the words right around each reference decide, never a nearby "not"
// on its own.
//
// classify(text) → {
//   refs:   every distinct reference, in spoken order, each with
//           intent: 'cited' | 'rejected' | 'corrected' | 'mentioned' | 'uncertain'
//   anaphoric: 'previous' when a sentence rejects what was said before
//              ("that is not the passage") with no earlier reference of its
//              own in this text to point at, else null
//   markers: true when anything in the text corrects, rejects or mentions
// }
//
// What counts:
//  · rejected — negation governing the reference itself: "not John 3:16",
//    "it is not Revelation 1:6", "not in John 3:16", "rather than / instead
//    of John 3:16"; or said of it straight after: "Malachi 3:8 is not the
//    passage / is wrong / is also wrong / isn't the right verse".
//    Not: "Do not be afraid, Isaiah 41:10", "not only John 3:16 but also…",
//    "John 3:16 is not just a verse".
//  · corrected — the reference just before a replacement: "John 3:16, sorry,
//    I mean John 3:17"; "…we are using Romans 8:28 instead".
//  · mentioned — an example or history: "some people quote Jeremiah 29:11",
//    "last week we read Romans 8:28", "for example John 3:16". Kept for the
//    operator, never shown on its own.
//  · uncertain — markers are present but the reference couldn't be placed in
//    one sentence. Kept for the operator, never shown on its own.
// The same reference said twice takes what was said about it last.
'use strict';
const { scan } = require('./parser');

// Sentences: at ; ! ? and at a full stop followed by a capital or the end
// (not "Rev. 1:6", not "3.16"). Commas don't split: "Romans chapter eight,
// verse twenty-eight" is one reference.
function sentences(text) {
  return String(text).split(/(?<=[;!?])\s+|(?<=\.)\s+(?=["“'(]?[A-Z])/).map(s => s.trim()).filter(Boolean);
}

const NEGATORS = new Set(['not', "isn't", "wasn't", "aren't", "weren't", 'never']);
const SKIP_BEFORE = new Set(['in', 'from', 'at', 'to', 'the', 'book', 'of', 'on']);
const NEG_VERBS = new Set(['reading', 'using', 'preaching', 'quoting', 'turning', 'going', 'looking', 'talking', 'citing']);

function negatedBefore(tokens, start) {
  let j = start - 1, skipped = 0;
  while (j >= 0 && SKIP_BEFORE.has(tokens[j]) && skipped < 3) { j--; skipped++; }
  if (j < 0) return false;
  if (NEGATORS.has(tokens[j])) return true;
  if (tokens[j] === 'than' && tokens[j - 1] === 'rather') return true;
  if (tokens[j] === 'instead' && tokens[j + 1] === 'of') return true;
  // "we are not reading John 3:16"
  if (NEG_VERBS.has(tokens[j]) && NEGATORS.has(tokens[j - 1])) return true;
  return false;
}

const NOUN = '(?:passage|text|verse|verses|scripture|reference|one|chapter|correct|right)';
const DET = '(?:(?:the|our|my|today\'s)\\s+)?(?:(?:correct|right)\\s+)?';
const SAID_OF = new RegExp('^(?:(?:is|was)\\s+(?:also\\s+)?(?:not|never)|isn\'t|wasn\'t)\\s+' + DET + NOUN + '\\b' +
  '|^(?:is|was)\\s+(?:also\\s+)?(?:wrong|incorrect|mistaken|a\\s+mistake|an\\s+error)\\b');

function negatedAfter(tokens, end) {
  return SAID_OF.test(tokens.slice(end, end + 7).join(' '));
}

// "I'm not saying Romans 8:28 is wrong": a double negative, not a rejection
const REPORTED = /\b(?:not|never|isn't|wasn't)\s+(?:\w+\s+)?(?:saying|suggesting|claiming|arguing|implying)\b(?:\s+that)?$/;
function reported(tokens, start) {
  return REPORTED.test(tokens.slice(Math.max(0, start - 5), start).join(' '));
}

// The comma clause a reference sits in ("Fear not, Isaiah 43:1": the "not"
// belongs to the clause before). The parser drops commas, so each comma
// clause is scanned on its own; a reference split across a comma ("chapter
// eight, verse twenty-eight") is not in any one clause and the sentence is
// used instead.
function clauseTokensFor(sentence, r) {
  for (const part of sentence.split(/,\s*/)) {
    const hit = scan(part).refs.find(c => key(c) === key(r));
    if (hit) return { tokens: scan(part).tokens, start: hit.start };
  }
  return null;
}

const REPLACES_BEFORE = /(?:\bi mean|\bi meant|\bsorry|\bcorrection|\bor rather|\bmake that|\bshould be|\b(?:correct|right) (?:passage|verse|reference|text|scripture|one) is)(?: (?:to|in|at|the|is|it|it's))*$/;
const REPLACES_AFTER = /^(?:\w+ )?instead\b/;
function replaces(tokens, start, end) {
  return REPLACES_BEFORE.test(tokens.slice(Math.max(0, start - 6), start).join(' ')) ||
    REPLACES_AFTER.test(tokens.slice(end, end + 2).join(' '));
}

const MENTIONED = /\b(?:for example|for instance|such as|some people (?:quote|say|use|misquote|cite)|people (?:often |always |sometimes )?(?:quote|misquote|cite)|last (?:week|sunday|time|month|year)|earlier (?:we|i)|yesterday|remember (?:when|how))\b/;
function mentionedBefore(tokens, start) {
  return MENTIONED.test(tokens.slice(Math.max(0, start - 8), start).join(' '));
}

// "That is not the passage", "no, that's wrong", "scratch that": rejects what
// was said just before, with no reference of its own
const ANAPHORA = new RegExp('\\b(?:that|this|it)(?:\\s+is|\\s+was|\'s)\\s+(?:not|never)\\s+' + DET + NOUN + '\\b' +
  '|\\b(?:that|this|it)\\s+(?:isn\'t|wasn\'t)\\s+' + DET + NOUN + '\\b' +
  '|\\b(?:that|this)(?:\\s+is|\\s+was|\'s)\\s+(?:the\\s+)?(?:wrong|incorrect)(?:\\s+' + NOUN + ')?\\b' +
  '|\\bscratch that\\b|\\bnot that (?:one|passage|verse|reference)\\b|\\bwrong (?:passage|verse|reference|scripture)\\b');

const key = r => `${r.book} ${r.chapter}:${r.verse}`;

function classify(text) {
  const whole = scan(text).refs;
  const final = new Map();        // key → { ref, intent } (last occurrence wins)
  let anaphoric = null, markers = false;
  const order = [];               // occurrences in spoken order: { key, intent }

  for (const sentence of sentences(text)) {
    const { tokens, refs } = scan(sentence);
    if (!refs.length) {
      if (ANAPHORA.test(tokens.join(' '))) {
        markers = true;
        // the last reference cited before it in this text, or else the one
        // said before this text (the route looks that up)
        const last = [...order].reverse().find(o => o.intent === 'cited');
        if (last) { last.intent = 'corrected'; final.set(last.key, { ...final.get(last.key), intent: 'corrected' }); }
        else anaphoric = 'previous';
      }
      continue;
    }
    for (const r of refs) {
      let intent = 'cited';
      const clause = sentence.includes(',') ? clauseTokensFor(sentence, r) : null;
      const before = clause ? negatedBefore(clause.tokens, clause.start) : negatedBefore(tokens, r.start);
      if (negatedAfter(tokens, r.end) && reported(tokens, r.start)) intent = 'uncertain';
      else if (before || negatedAfter(tokens, r.end)) intent = 'rejected';
      else if (mentionedBefore(tokens, r.start)) intent = 'mentioned';
      if (intent !== 'cited') markers = true;
      if (intent === 'cited' && replaces(tokens, r.start, r.end)) {
        markers = true;
        const prev = [...order].reverse().find(o => o.intent === 'cited' && o.key !== key(r));
        if (prev) { prev.intent = 'corrected'; final.set(prev.key, { ...final.get(prev.key), intent: 'corrected' }); }
      }
      order.push({ key: key(r), intent });
      final.set(key(r), { ref: final.has(key(r)) ? final.get(key(r)).ref : r, intent });
    }
  }

  // every reference the whole text holds, in order; one that could not be
  // placed in a single sentence is uncertain if anything else is in doubt
  const out = [], seen = new Set();
  for (const r of whole) {
    const k = key(r);
    if (seen.has(k)) continue;
    seen.add(k);
    const f = final.get(k);
    const { start, end, ...ref } = r;
    out.push({ ...ref, intent: f ? f.intent : (markers ? 'uncertain' : 'cited') });
  }
  return { refs: out, anaphoric, markers };
}

module.exports = { classify, sentences };
