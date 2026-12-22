// What may happen with something heard, decided in one place:
//   'project' -- very sure: may go on screen by itself, if the operator has
//                automatic projection switched on
//   'queue'   -- likely: prepared for the operator at once, who decides
//   'low'     -- too weak to be worth the operator's attention; dropped
//
// Being sure is not a matter of the number alone. Only words that name the
// verse outright can project: one reference, cited (not mentioned, rejected or
// corrected), given to the church to follow (asked, below), standing alone, in
// current speech; or an instruction about the
// verse already on screen ("next verse", or reading straight on into it: the
// words of the verse after the one shown). A quotation, a paraphrase, a story
// or anything an AI proposed is a reading of what was meant, and a reading is
// never shown to the congregation without the operator.
//
// Both levels can be set in .env: DIVERSE_SHOW_CONFIDENCE (default 0.93) and
// DIVERSE_QUEUE_CONFIDENCE (default 0.6).
const level = (name, fallback) => {
  const n = Number(process.env[name]);
  return process.env[name] && n > 0 && n <= 1 ? n : fallback;
};
const levels = () => ({ show: level('DIVERSE_SHOW_CONFIDENCE', 0.93), queue: level('DIVERSE_QUEUE_CONFIDENCE', 0.6) });

// While the sentence is still being spoken: has the preacher moved on from the
// reference they named? after: the words heard since. Words that take it back
// keep it for the operator; words that may carry it on ("and", "to", "verse")
// mean the next one has to be heard first.
const DOUBT = /\b(?:no|not|never|isn't|wasn't|sorry|wait|mean|meant|actually|correction|rather|instead|wrong|scratch|oops|excuse|forgive|maybe)\b/;
const CARRIES_ON = /^(?:or|and|to|through|thru|till|until|verses?|chapters?|from|\d+)$/;
const FOLLOWING_WORDS = 3;
function settled(after) {
  return after.length >= FOLLOWING_WORDS && !DOUBT.test(after.slice(0, 8).join(' ')) && !CARRIES_ON.test(after[after.length - 1]);
}

// A verse can be named without being asked for: "I am not going to read John
// 3:16", "tomorrow we will look at Romans 8:28", "Mark 5:30 is when we meet".
// So can a verse of something else: "verse 2 of the hymn". Where the words
// around it say so, or leave it open, it waits for the operator.
// before / after: the words on either side of the reference.
const NEGATED = /\b(?:not|never|without|don't|dont|won't|didn't|isn't|wasn't|can't|cannot|shouldn't|wouldn't|couldn't|doesn't|haven't|hasn't|nor)\b/;
const ANOTHER_TIME = /\b(?:tomorrow|yesterday|later|previously|earlier|(?:last|next|another|other)\s+(?:day|week|weekend|month|year|time|night|service|meeting|sunday|monday|tuesday|wednesday|thursday|friday|saturday)|on\s+(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)|used to|remember when|when i was|years? ago)\b/;
const HEDGED = /\b(?:if|unless|whether|maybe|perhaps|probably|think|thought|guess|suppose|asked|asking|told|tell me|wrote|texted|was it|is it|could be|might be|somewhere|something like|(?:people|somebody|someone|they)\s+(?:say|said|saying|quotes?|quoted|like|love|use|used))\b/;
const INVITES = /\b(?:turn|open|go|come|look|flip|join me|follow me)\b(?:\s+[\w']+){0,5}?\s+(?:to|at|in|with)\b|\blet(?:'s|\s+us|\s+me)\s+(?:all\s+|now\s+)?(?:read|turn|open|go|look|see|hear)\b|\bread\s+with\s+me\b|\b(?:please|now|and)\s+read\b/g;
const OTHER_BOOK = /\b(?:hymns?|hymnal|songs?(?!\s+of\s+(?:solomon|songs))|page|chorus|stanza|choir|anthem|bulletin)\b/;
const CLOCK = /^(?:is\s+(?:when|the\s+time|our\s+time|too)|pm\b|p\s*\.?\s*m\b|a\s*\.\s*m\b|o'?clock|sharp|minutes|hours|people|naira|dollars|percent)/;
const LEFT_OPEN = /^(?:or\s+(?:so|something|is it|was it)|i\s+(?:think|guess|believe\s+it)|maybe|right\b|isn't|you\s+(?:will|would|can)\s+see|when\s+you)/;
function aside(before, after) {
  const pre = before.slice(-10).join(' '), post = after.slice(0, 7).join(' ');
  if (ANOTHER_TIME.test(pre) || ANOTHER_TIME.test(post) || OTHER_BOOK.test(pre) || OTHER_BOOK.test(post)) return true;
  if (CLOCK.test(post) || LEFT_OPEN.test(post) || /\bnumber$/.test(pre) || /\babout$/.test(pre)) return true;
  // "I don't know about you, but turn with me to ..." is an invitation all the
  // same; "don't turn to ..." is not
  if (invitation(pre)) return false;
  return NEGATED.test(pre) || HEDGED.test(pre);
}
function invitation(pre) {
  const last = [...pre.matchAll(INVITES)].pop();
  return Boolean(last) && !NEGATED.test(pre.slice(0, last.index).trim().split(/\s+/).slice(-3).join(' '));
}

// Not being an aside is not enough: people say references for many reasons
// ("she has Jeremiah 29:11 tattooed on her arm"). There has to be a sign that
// the verse is being given to the church to follow:
//   an invitation     "turn with me to ..."
//   an introduction   "the Bible says in ...", "our text is ...", "... says"
//   the reference said by itself, as an announcement
//   the verse's own words straight after it
// wordings: the verse in the edition in use and in familiar ones.
const INTRODUCES = new RegExp('\\b(?:' + [
  "(?:bible|scripture|text|passage|reading|word(?:\\s+of\\s+god)?|verse|psalmist|apostle|paul|jesus|prophet|lord|god|it)\\s+(?:\\w+\\s+)?(?:says?|said|tells?|reads?|declares?|comes?|taken|is|records?)(?:\\s+(?:us|that|from|found|taken|written|to|in|the|book|of|gospel|according))*",
  "(?:book|gospel|epistle|letter)\\s+(?:of|to)(?:\\s+the)?", "want\\s+(?:us|you)\\s+to\\s+(?:\\w+\\s+){0,3}\\w+", 'show\\s+you\\s+(?:\\w+\\s+)?(?:in|from)', 'all\\s+read'].join('|') + ')$');
const INTRODUCED = /^(?:and\s+)?(?:it\s+|he\s+|the\s+bible\s+)?(?:says?|reads|tells\s+us|declares)\b/;
const FILLER = new Set('amen hallelujah now so and okay ok alright church again please in the then yes well look first next brothers sisters saints beloved'.split(' '));
function asked(before, after, wordings) {
  const pre = before.slice(-10).join(' ');
  if (invitation(pre) || INTRODUCES.test(pre) || INTRODUCED.test(after.slice(0, 5).join(' '))) return true;
  if (!after.length) return before.length <= 4 && before.every(w => FILLER.has(w));
  const next = after.slice(0, 8);
  if (next.length < 3) return false;
  return wordings.some(text => {
    const has = new Set(String(text || '').toLowerCase().replace(/[^a-z' ]+/g, ' ').split(/\s+/));
    return next.filter(w => has.has(w)).length >= Math.max(3, Math.ceil(next.length * 0.6));
  });
}
// The same for an instruction about the verse on screen ("next verse",
// "verse 8"): words: the last of what was said
function otherThing(words) {
  const t = words.slice(-14).join(' ');
  return OTHER_BOOK.test(t) || /\bverses?(?:\s+\d+)?\s+of\b(?!\s+(?:the\s+(?:same|chapter|passage)|chapter))/.test(t);
}

// ctx: { current, final, settled, markers, retracted, ai, aside, asked }
function grade(result, ctx) {
  const { show, queue } = levels();
  const sure = Number(result.confidence) || 0;
  if (!ctx.ai && !ctx.aside && ctx.current && result.verseData && !result.verseData.fallback && result.verseData.verification !== 'unverified') {
    if (result.type === 'navigate' && !(result.command && result.command.soft) && sure >= show) return 'project';
    if (result.type === 'explicit' && result.source === 'parser' && ((result.intent === 'cited' && ctx.asked) || result.intent === 'assembled') &&
      !result.also && !result.candidates && !ctx.markers && !ctx.retracted && (ctx.final || ctx.settled) && sure >= show) return 'project';
  }
  return result.verseData && sure < queue ? 'low' : 'queue';
}

module.exports = { grade, settled, aside, asked, otherThing, levels };
