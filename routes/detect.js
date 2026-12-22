const express = require('express');
const router = express.Router();
const { storyCard } = require('../services/scriptureSearch');
const { parse, scan, looksLikeReference: parserLooks, danglingBook, normaliseNumbers } = require('../services/parser');
const attention = require('../services/attention');
const intent = require('../services/intent');
const latency = require('../services/latency');
const stories = require('../services/stories');
const diag = require('../services/diagnostics');
const { detectScripture } = require('../services/claude');
const { validateReference, normaliseBook } = require('../services/validation');
const { getPassage, localVerse } = require('../services/bibleDb');
const quotes = require('../services/quoteMatch');
const navigation = require('../services/navigation');
const reading = require('../services/reading');
const finder = require('../services/verseFinder');
const bible = require('../services/bibleScan');
const confidence = require('../services/confidence');
finder.warmUp();
quotes.warmUp();
// The names of every installed edition are compiled the first time anything is
// read; done now, the first reference of the day does not pay for it
try { parse('John 3:16'); } catch (e) { /* no Bible yet */ }

const SCRIPTURE_CUE = /\b(verses?|chapters?|book of|bible|scriptures?|it is written|the word says|says|saith|said|psalms?|gospel|epistle|prophet|apostle|amplified|translation|version)\b/i;
const AI_MIN_GAP_MS = 3000;
// The whole AI layer for one request: past this it fails closed (nothing
// shown from it). Local results never wait for it: they are answered before
// the AI layer is reached.
const AI_DEADLINE_MS = () => Number(process.env.DIVERSE_AI_TIMEOUT_MS) > 0 ? Number(process.env.DIVERSE_AI_TIMEOUT_MS) : 15000;
const NEGATED_SPEECH = /\b(?:not|never|isn't|wasn't|rather than|instead of|wrong|incorrect)\b/i;
const BOOK_OK = v => v.valid || v.code !== 'BOOK_NOT_FOUND';

let lastAiCheck = 0;

// Independent local evidence for an AI-proposed reference. This is deliberately
// softer than an exact quote: a genuine paraphrase such as "God loved everybody
// ... sent Jesus" still shares distinctive words with John 3:16. Generic sermon
// language and a confidence score alone are not enough.
function hasLocalVerseEvidence(spoken, candidate) {
  const book = normaliseBook(candidate && candidate.book) || (candidate && candidate.book);
  const chapter = Number(candidate && candidate.chapter);
  const verse = Number(candidate && candidate.verse);
  if (!book || !Number.isInteger(chapter) || !Number.isInteger(verse)) return false;
  const verseText = finder.verseText(book, chapter, verse);
  if (!verseText) return false;
  const heard = new Set(finder.contentWords(spoken));
  const distinct = new Set(finder.contentWords(verseText));
  let shared = 0;
  for (const word of distinct) {
    if (heard.has(word) && ++shared >= 2) return true;
  }
  return false;
}

// A new listening session: forget the previous one's cross-utterance memory
// (a book waiting for its numbers, unclear references, what was cited and
// rejected). Memory only; nothing stored is touched.
router.post('/detect/reset', (req, res) => {
  attention._reset();
  res.json({ ok: true });
});

// The verse in the edition it was asked for in, and in the two most people quote
const wordings = v => [v.text, ...['KJV', 'BSB'].map(code => (localVerse(v.book, v.chapter, v.verse, code) || {}).text)];

// "1st John 1:2" may have been 2 or 3 John: the same place in each book of the name
const namesakes = r => {
  const bare = String(normaliseBook(r.book) || r.book).replace(/^[1-3] /, '');
  return ['', '1 ', '2 ', '3 '].map(n => localVerse(n + bare, r.chapter, r.verse, 'KJV')).filter(Boolean);
};

router.post('/detect', async (req, res) => {
  // fast: parser + quote matching only (used on live words while the
  // preacher is still talking); the AI layer runs on finished sentences
  // current: the verse on screen, for the preacher's cues ("next verse",
  // "take it back", "verse 17"); interim: words still being spoken
  // said: with interim words, the whole sentence so far. text is only its
  // newest words (the rest was checked already); stories and quotations are
  // often longer than that and are looked for in more of it.
  const { text, context = '', activeTranslation = 'KJV', fast = false, interim = false } = req.body;
  const sentence = interim && typeof req.body.said === 'string' && req.body.said.length >= String(text || '').length ? req.body.said.slice(-2000) : String(text || '');
  const lately = interim ? sentence.split(/\s+/).slice(-40).join(' ') : sentence;
  if (!text || text.trim().length < 3) return res.json({ type: 'none' });

  // Recognition providers can finish out of order. Use when the audio was
  // heard (not when the HTTP request arrived) to order cross-utterance memory.
  // Older clients are supported: a missing or implausible timestamp becomes
  // server receipt time. Stale requests may still be parsed independently, but
  // cannot overwrite or consume context belonging to newer speech.
  const heardAt = attention.normaliseHeardAt(req.body.heardAt);
  // The rolling AI window combines multiple sentences, so it must not create,
  // replace or consume the time-sensitive cross-utterance book/reference state.
  // Interim captions may be revised while the same utterance is still forming.
  // They can surface a clear explicit reference, but must not advance the
  // cross-utterance clock or invalidate the final version of that sentence.
  const contextIsCurrent = !req.body.ai && !interim && attention.observe(heardAt);

  // Every answer also goes to the session report (services/diagnostics.js):
  // what was heard, and what came of it
  let dangling = null;
  // What the words say about each reference (cited, rejected, corrected,
  // mentioned): see services/intent.js. retract: references this speech
  // rejects, so the operator can drop them from the queue.
  // If the classification itself fails, fail closed: nothing retracted, and
  // markers set so nothing qualifies for the screen
  let said;
  try { said = intent.classify(text); } catch (e) { said = { refs: [], anaphoric: null, markers: true }; console.error('[Intent]', e.message); }
  const finalSpeech = !interim && !req.body.ai;
  let retract = [];
  // Words still arriving: what has been said since the last reference, and
  // whether the sentence so far names anything else or takes something back
  let before = [], after = null, soFar = said, aside = true;
  try {
    const heard = scan(sentence);
    const last = heard.refs[heard.refs.length - 1];
    if (last) { before = heard.tokens.slice(0, last.start); after = heard.tokens.slice(last.end); }
    aside = last ? confidence.aside(before, after) : confidence.otherThing(heard.tokens);
    if (interim) soFar = intent.classify(sentence);
  } catch (e) { soFar = { refs: [], anaphoric: null, markers: true }; }
  const answer = result => {
    // Nothing heard before a rejection may bring the rejected verse back
    // (a slow Whisper result for earlier words), whatever layer found it
    const rejected = r => r && attention.isRejected({ book: normaliseBook(r.book) || r.book, chapter: r.chapter, verse: r.verse }, heardAt);
    const fromData = d => d && d.book ? d : null;
    if (result.verseData && rejected(fromData(result.verseData) || result.reference)) {
      result = { type: 'none' };
    }
    if (result.also) { result.also = result.also.filter(d => !rejected(d)); if (!result.also.length) delete result.also; }
    if (result.candidates) { result.candidates = result.candidates.filter(c => !rejected(c)); if (!result.candidates.length) { delete result.candidates; if (result.type === 'implicit') result = { type: 'none' }; } }
    if (retract.length && finalSpeech) result.retract = retract;
    if (result.type === 'explicit' && !result.intent) result.intent = 'inferred';
    // Keep an older, independently understood reference available to the
    // operator's queue, but never let it mutate cross-utterance context. The
    // Operator's heardAt screen guard will prevent it replacing newer content.
    if (!req.body.ai && !attention.isCurrent(heardAt)) {
      result.stale = true; // queue for the operator; never touches the screen or context
      diag.record('stale', { via: req.body.via || 'unknown' });
    }
    if (result.type === 'explicit' && result.intent === 'cited' && result.verseData && contextIsCurrent) {
      attention.noteCited([result.verseData, ...(result.also || [])].filter(d => d.book), heardAt);
    }
    // How sure this is, and so what may be done with it (services/confidence.js)
    result.tier = confidence.grade(result, { ai: Boolean(req.body.ai), current: !result.stale && attention.isCurrent(heardAt), final: finalSpeech,
      settled: interim && soFar.refs.length === 1 && Boolean(after) && confidence.settled(after), markers: said.markers || soFar.markers, retracted: retract.length > 0, aside,
      asked: Boolean(result.type === 'explicit' && after && result.verseData) && confidence.asked(before, after, wordings(result.verseData)) });
    // The last word so far is the reference's own number: "John 3:1" may yet
    // become "John 3:16". The page waits a moment before preparing it.
    if (interim && result.type === 'explicit' && result.source === 'parser' && after && !after.length) result.unsettled = true;
    // "next verse" may go on "... of the song", and a spoken instruction that
    // is not clear yet may become so: the end of the sentence decides.
    if (interim && result.type === 'navigate') {
      if (result.tier !== 'project') result.unsettled = true;
      else if (result.command.kind === 'step' && /\b(?:verse|chapter)$/i.test(sentence.trim())) { result.unsettled = true; result.brief = true; }   // a moment for "of"
    }
    if (result.tier === 'low') result = { type: 'none', tier: 'low' };
    try {
      const finished = !interim && !req.body.ai && req.body.via;
      if (finished) diag.record('heard', { text: String(text).slice(0, 300), via: req.body.via, words: String(text).trim().split(/\s+/).length });
      if (result.type === 'explicit' && result.verseData) diag.record('found', { ref: result.verseData.reference, source: result.source || 'ai' });
      else if (result.type === 'navigate' && result.verseData) diag.record('cue', { cue: String(text).slice(-60), ref: result.verseData.reference });
      else if (result.type === 'implicit' && result.source === 'nearest' && !req.body.ai) diag.record('nearest', { said: String(text).slice(0, 120) });
      else if (finished && (result.type === 'none' || result.type === 'implicit') && parserLooks(text)) diag.record('missed', { text: String(text).slice(0, 300) });
      // something sounded like a reference but wasn't clear: the listening
      // page sends that moment's audio to Whisper again, with Bible vocabulary
      if (!req.body.ai && (result.source === 'nearest' || (result.type === 'none' && (dangling || (finished && parserLooks(text)))))) result.listenAgain = true;
      // A Bible story being told ("remember Abraham sacrificing Isaac?"): its
      // reference is offered to the operator, as soon as enough of it has been
      // said. Never while a passage is being read, each story once in 3 minutes.
      if ((finished || interim) && result.type !== 'reading') {
        // Stories are suggestions from NEW speech only. Prior context may
        // explain a sentence, but must not independently trigger another card.
        const told = stories.fresh(stories.match(lately, context));
        if (told.length) result.stories = told.map(storyCard);
      }
    } catch (e) {}
    return res.json(result);
  };
  // The verse on screen: from the page that's listening, or else whatever is
  // really on screen (another operator page may have put it there)
  let current = req.body.current || null;
  let onScreen = current;                         // for "is this being read?" — every request
  if (req.app.locals.screen) {
    const on = req.app.locals.screen();
    const v = on && on.action === 'SHOW_VERSE' && on.verse;
    // the translation the operator chose, even while a KJV fallback is on screen (requestedTranslation)
    const real = v && v.book && v.chapter && v.verse ? { book: v.book, chapter: v.chapter, verse: v.verse, verseEnd: v.verseEnd,
      translation: String(v.requestedTranslation || v.translation || activeTranslation).split('/')[0] } : null;
    if (!onScreen) onScreen = real;
    if (!current && req.body.cues !== false) current = real;
  }

  try {
    // ── LAYER 1: Local parser — fast, offline, zero cost ──
    let parsed = parse(text, activeTranslation);
    // The rolling AI window analyses several sentences together; it must never
    // issue a state-changing translation command. Only direct speech parsing
    // may change the active edition.
    if (req.body.ai && parsed && parsed.translationOnly) return answer({ type: 'none' });

    // Rejected or corrected references: retracted from the queue, remembered
    // so that late results can't bring them back. "That is not the passage"
    // with no reference of its own points at what was cited just before.
    if (finalSpeech) {
      const gone = said.refs.filter(r => r.intent === 'rejected' || r.intent === 'corrected');
      if (said.anaphoric && contextIsCurrent) gone.push(...attention.recentCited(heardAt));
      const seen = new Set();
      for (const r of gone) {
        const v = validateReference(r.book, r.chapter, r.verse);
        const b = v.normalised || r.book, k = `${b} ${r.chapter}:${r.verse}`;
        if (BOOK_OK(v) && !seen.has(k)) { seen.add(k); retract.push({ book: b, chapter: r.chapter, verse: r.verse, reference: k }); }
      }
      if (retract.length) attention.noteRejected(retract, heardAt);
    }

    // ── LAYER 1·: a book said just before, its numbers now ──
    // "turn to Romans" … "chapter eight verse twenty eight" → Romans 8:28,
    // whatever book is on screen
    const waiting = !parsed && contextIsCurrent && attention.pendingBook(heardAt);
    if (waiting) {
      const cmd = navigation.cue(text);
      const flat = normaliseNumbers(String(text)).toLowerCase();
      let ch, vs, ve;
      const colon = flat.match(/\b(\d{1,3})\s*[:.]\s*(\d{1,3})\b/);
      if (cmd && cmd.kind === 'goto' && cmd.chapter) { ch = cmd.chapter; vs = cmd.verse; ve = cmd.verseEnd; }
      else if (colon) { ch = +colon[1]; vs = +colon[2]; }
      else { const c = flat.match(/\bchapters?\s+(\d{1,3})\b/); if (c) { ch = +c[1]; vs = 1; } }
      if (ch && vs) {
        attention.clearBook(heardAt);
        const v = validateReference(waiting, ch, vs);
        if (v.valid) {
          const verseData = await getPassage(v.normalised || waiting, ch, vs, ve, activeTranslation, { live: true });
          if (verseData) {
            console.log(`[Parser] ${verseData.reference} — joined with "${waiting}" said just before`);
            // both parts were said outright (book, then numbers): as sure as a named reference, so it may be shown (0.93)
            return answer({ type: 'explicit', verseData, confidence: 0.94, source: 'parser', intent: 'assembled', notice: `${waiting} (said just before) + ${ch}:${vs} → ${verseData.reference}` });
          }
        }
      }
    }
    // a book named without its numbers yet: remember it for the next words
    // (not one the sentence negates or rejects: "not the book of Romans"
    // must never be joined with the numbers said next)
    if (!parsed && contextIsCurrent) { dangling = danglingBook(text); if (dangling && !NEGATED_SPEECH.test(text) && !said.anaphoric) attention.noteBook(dangling, heardAt); }

    // ── LAYER 1a: the preacher moving through the passage on screen ──
    // also with an edition named in the same breath: "read the next verse in
    // the NKJV" moves on AND changes edition (the edition's real text only)
    const switchTo = parsed && parsed.translationOnly ? parsed.translation : null;
    if ((!parsed || switchTo) && current && current.book) {
      const command = navigation.cue(text, { edition: Boolean(switchTo) });
      // "verse 1…" while still speaking may become "verse 16": the page waits a
      // word, or for the end of the sentence, before jumping to a number that
      // could still be another one in this chapter (unsettled).
      // Short cues ("next", "go to 17", "read that again") only count once the
      // sentence is finished: while still being spoken they may grow into
      // ordinary preaching ("next week", "go to 17 different churches").
      if (command && !(interim && command.deferInterim)) {
        const target = navigation.resolve(command, { ...current, book: normaliseBook(current.book) || current.book });
        if (target) {
          const verseData = await getPassage(target.book, target.chapter, target.verse, target.verseEnd, switchTo || current.translation || activeTranslation, { live: true });
          // a requested edition that can't give this passage falls through to
          // the translation change, which the Operator page reports honestly
          const stoodIn = switchTo && verseData && (verseData.fallback || String(verseData.translation).split('/')[0] !== switchTo);
          if (verseData && !stoodIn) {
            console.log(`[Cue] ${command.kind === 'step' ? command.dir + ' ' + command.unit : command.kind === 'repeat' ? 'repeat current passage' : 'verse ' + command.verse} → ${verseData.reference}${switchTo ? ' in ' + switchTo : ''}`);
            return answer({ type: 'navigate', command: { kind: command.kind, dir: command.dir, unit: command.unit, verse: command.verse, chapter: command.chapter, soft: command.soft, times: navigation.count(sentence, command), ...(command.kind === 'step' ? { other: navigation.count(sentence, command, true) } : {}) }, verseData, confidence: 0.95, source: 'cue',
              ...(interim && command.kind === 'goto' && command.atEnd && navigation.mayGrow(command.verseEnd || command.verse, target.book, target.chapter) ? { unsettled: true } : {}),
              ...(switchTo ? { new_translation: switchTo } : {}) });
          }
        }
      }
    }

    // ── LAYER 1b': reading through the passage on screen ──
    // While it's being read aloud nothing else may replace it (its words
    // also appear in parallel passages); when the reading moves into the next
    // verse, the screen follows.
    if (!parsed && onScreen && onScreen.book) {
      const rel = reading.relation(text, { ...onScreen, book: normaliseBook(onScreen.book) || onScreen.book });
      if (rel.state === 'next' && req.body.cues !== false && !req.body.ai) {
        const verseData = await getPassage(rel.next.book, rel.next.chapter, rel.next.verse, undefined, onScreen.translation || activeTranslation, { live: true });
        if (verseData) {
          console.log(`[Reading] moved on to ${verseData.reference}`);
          return answer({ type: 'navigate', command: { kind: 'step', dir: 'next', unit: 'verse', follow: true }, verseData, confidence: 0.95, source: 'reading' });
        }
      }
      if (rel.state === 'current' || rel.state === 'next') return answer({ type: 'reading', reference: `${onScreen.book} ${onScreen.chapter}:${onScreen.verse}` });
    }

    // ── LAYER 1b: quoted KJV words — offline, a few milliseconds ──
    // Nothing waits for an index to be built. In the first seconds after a
    // first start a named verse goes on without one, checked only against its
    // namesakes (1, 2 and 3 John); anything else is looked for in the Bible itself.
    const gone = new AbortController();
    res.on('close', () => { if (!res.writableEnded) gone.abort(); });   // newer words are already on their way
    const exists = parsed && !parsed.translationOnly && validateReference(parsed.book, parsed.chapter, parsed.verse).valid;
    const words = quotes.isReady() && finder.isReady() || (parsed && (exists || parsed.translationOnly))
      ? { match: quotes.match, find: finder.find }
      : await bible.reader(context + ' ' + sentence, { signal: gone.signal });
    if (gone.signal.aborted) return;
    let quoted = exists && !quotes.isReady() ? quotes.matchAmong(text, namesakes(parsed)) : words.match(parsed ? text : lately);
    // A quote that runs across the end of the last sentence into this one:
    // match the two together, ignoring anything the last sentence matched
    // alone. Helped by earlier words, it's only ever a suggestion (never
    // strong): old words must not put a verse on screen.
    if (!quoted.length && context) {
      const tail = String(context).split(/\s+/).slice(-25).join(' ');
      const before = words.match(tail).map(q => q.book + q.chapter + ':' + q.verse);
      quoted = words.match(tail + ' ' + text).filter(q => !before.includes(q.book + q.chapter + ':' + q.verse)).map(q => ({ ...q, strong: false }));
    }
    const quoteTranslation = (parsed && parsed.translation) || activeTranslation;

    if (parsed) {
      // Translation-only change
      // The operator handles this from the response; a WebSocket copy as well alerted twice
      if (parsed.translationOnly) {
        // Translation changes are acted on only after the speech is complete;
        // partial captions can still be revised into ordinary sermon wording.
        if (interim) return answer({ type: 'none' });
        return answer({ type: 'translation_change', new_translation: parsed.translation, confidence: parsed.confidence });
      }

      // Only what is cited is actionable, in spoken order; mentions and
      // anything uncertain wait in the queue; rejected ones are dropped
      let mentioned = [];
      if (said.markers && said.refs.length) {
        const pick = r => { const { intent: _i, ...ref } = r; return { ...ref, translation: parsed.translation || ref.translation }; };
        const cited = said.refs.filter(r => r.intent === 'cited').map(pick);
        mentioned = said.refs.filter(r => r.intent === 'mentioned' || r.intent === 'uncertain').map(pick);
        if (!cited.length) {
          if (!mentioned.length) return answer({ type: 'none' });
          return answer({ type: 'implicit', source: 'parser', intent: 'mentioned',
            candidates: mentioned.map(m => ({ book: validateReference(m.book, m.chapter, m.verse).normalised || m.book, chapter: m.chapter, verse: m.verse, confidence: 0.6, snippet: 'mentioned, not cited' })) });
        }
        parsed = { ...cited[0], confidence: Math.min(cited[0].confidence || parsed.confidence, parsed.confidence), ...(cited.length > 1 ? { more: cited.slice(1) } : {}) };
      }

      // Full explicit reference — validate then fetch
      const { book, chapter, verse, verseEnd, translation, confidence } = parsed;

      // Hard gate: reject NaN or non-positive integers
      if (!Number.isInteger(chapter) || !Number.isInteger(verse) || chapter < 1 || verse < 1) {
        return answer({ type: 'none' });
      }

      const validation = validateReference(book, chapter, verse);

      // A reference that doesn't exist ("Matthew 11:35" — chapter 11 ends at 30)
      // is nearly always a misheard number. No red error mid-sermon: the
      // verse the quoted words point to if there is one, otherwise the closest
      // real verses go to the queue for the operator.
      if (!validation.valid) {
        if (validation.code === 'BOOK_NOT_FOUND') return answer({ type: 'none' });
        // only words said right around the reference count (the start of a
        // long caption sentence may hold an earlier quote)
        const around = String(text).split(/\s+/).slice(-20).join(' ');
        const strongQuote = words.match(around).find(q => q.strong);
        if (strongQuote) {
          const verseData = await getPassage(strongQuote.book, strongQuote.chapter, strongQuote.verse, undefined, translation, { live: true });
          if (verseData) {
            console.log(`[Parser] ${book} ${chapter}:${verse} doesn't exist — the quoted words are ${verseData.reference}`);
            return answer({ type: 'explicit', verseData, confidence: 0.93, source: 'quote', notice: `${book} ${chapter}:${verse} doesn't exist — showing ${verseData.reference}, which matches the words quoted` });
          }
        }
        const near = navigation.nearest(validation.normalised || book, chapter, verse);
        attention.noteCandidates(near, heardAt);
        console.log(`[Parser] ${book} ${chapter}:${verse} doesn't exist — suggesting ${near.map(n => n.chapter + ':' + n.verse).join(', ')}`);
        return answer({ type: 'implicit', source: 'nearest', notice: `${validation.message.replace(/ Verse \d+ does not exist\.| Chapter \d+ does not exist\./, '')} — the closest verses are in the queue`,
          candidates: near.map(n => ({ book: n.book, chapter: n.chapter, verse: n.verse, confidence: 0.6, snippet: n.why })) });
      }

      // The words quoted in the same breath point at a different verse
      const named = validation.normalised || book;
      const conflict = quoted.find(q => q.strong && !(q.book === named && q.chapter === chapter && q.verse >= verse && q.verse <= (verseEnd || verse)));

      // Same book name and verse but a different number in front ("1st John
      // 1:2" said while quoting 3 John 1:2): the number was misheard — the
      // quoted words are the stronger evidence
      const bare = name => name.replace(/^[1-3] /, '');
      if (conflict && bare(conflict.book) === bare(named) && conflict.chapter === chapter && conflict.verse === verse) {
        const fixed = await getPassage(conflict.book, chapter, verse, verseEnd, translation, { live: true });
        if (fixed) {
          console.log('[Parser] ' + named + ' corrected to ' + conflict.book + ' from the quoted words');
          return answer({ type: 'explicit', reference: { book: conflict.book, chapter, verse, verseEnd, translation }, verseData: fixed, confidence: 0.95, source: 'quote' });
        }
      }

      const verseData = await getPassage(named, chapter, verse, verseEnd, translation, { live: true });
      if (!verseData) return answer({ type: 'none' });

      // Also offered: the quoted verse if it differs, and for "Psalm 11" the
      // run-together reading "Psalm 1:1"
      const offers = [];
      if (conflict) offers.push({ book: conflict.book, chapter: conflict.chapter, verse: conflict.verse, confidence: 0.9, snippet: 'quoted words match' });
      for (const m of mentioned) offers.push({ book: validateReference(m.book, m.chapter, m.verse).normalised || m.book, chapter: m.chapter, verse: m.verse, confidence: 0.6, snippet: 'mentioned, not cited' });
      for (const alt of parsed.alternatives || []) offers.push({ book: named, chapter: alt.chapter, verse: alt.verse, confidence: 0.7, snippet: `or ${named} ${alt.chapter}:${alt.verse}` });

      // More references in the same breath ("Romans 8:28 and Philippians 4:13"):
      // the first goes up, the others wait in the queue, ready to push
      const also = [];
      for (const more of (parsed.more || []).slice(0, 4)) {
        const v = validateReference(more.book, more.chapter, more.verse);
        if (!v.valid) continue;
        const d = await getPassage(v.normalised || more.book, more.chapter, more.verse, more.verseEnd, more.translation || translation, { live: true });
        if (d) also.push(d);
      }

      console.log('[Parser] ' + verseData.reference + ' (' + translation + ') conf:' + confidence + (conflict ? ' — quote matches ' + conflict.book + ' ' + conflict.chapter + ':' + conflict.verse : '') + (also.length ? ' + ' + also.map(d => d.reference).join(', ') : ''));
      return answer({ type: 'explicit', reference: { book, chapter, verse, verseEnd, translation }, verseData, confidence, source: 'parser', intent: 'cited',
        candidates: offers.length ? offers : undefined, also: also.length ? also : undefined });
    }

    // A clearly quoted verse: show it like a named reference
    if (quoted.length && quoted[0].strong) {
      const q = quoted[0];
      const verseData = await getPassage(q.book, q.chapter, q.verse, undefined, quoteTranslation, { live: true });
      if (verseData) {
        console.log('[Quote] ' + verseData.reference + ' (' + q.hits + ' phrases)');
        return answer({ type: 'explicit', reference: { book: q.book, chapter: q.chapter, verse: q.verse, translation: quoteTranslation }, verseData, confidence: 0.92, source: 'quote' });
      }
    }
    // A half-heard reference completed by what came next: shown
    const complete = async (refs, why) => {
      const r = contextIsCurrent ? attention.completes(refs, heardAt) : null;
      if (!r) return null;
      const verseData = await getPassage(r.book, r.chapter, r.verse, undefined, quoteTranslation, { live: true });
      if (!verseData) return null;
      console.log(`[Attention] ${verseData.reference} — ${why} completed the unclear reference`);
      return answer({ type: 'explicit', verseData, confidence: 0.9, source: 'attention', notice: `${verseData.reference} — ${why} matched the unclear reference heard just before` });
    };

    // Focusing harder on a half-heard reference: its few likely readings are
    // compared directly with what's said now, so a short match is enough
    const waitingFor = contextIsCurrent ? attention.pending(heardAt) : [];
    if (waitingFor.length) {
      const hit = waitingFor.find(c => reading.matches(text, c.book, c.chapter, c.verse, activeTranslation));
      if (hit) { const done = await complete([hit], 'the words that followed'); if (done) return done; }
    }

    // Partly quoted: suggest, the operator decides
    if (quoted.length) {
      const done = await complete(quoted, 'the words quoted');
      if (done) return done;
      return answer({ type: 'implicit', candidates: quoted.map(q => ({ book: q.book, chapter: q.chapter, verse: q.verse, confidence: 0.7 })), source: 'quote' });
    }

    // ── LAYER 1c: the verse being talked about, from its telling words —
    // paraphrased, or misheard by speech-to-text ("Isaac sold in that land")
    // — offline. On words still being spoken it is a suggestion at most.
    let found = [];
    if (interim) {
      const spoken = words.find(lately.split(/\s+/).slice(-24).join(' '), 5);
      const [a, b] = spoken;
      // clearly ahead, and enough said that the next words won't change it
      if (finder.judge(spoken) && a.words >= 4 && a.confidence >= 0.8 && (!b || a.score >= b.score * 1.2)) {
        return answer({ type: 'implicit', candidates: [{ book: a.book, chapter: a.chapter, verse: a.verse, confidence: Math.min(0.8, a.confidence) }], source: 'finder' });
      }
    } else {
      // Only NEW speech can originate a verse suggestion. Context is sent
      // to the AI below for interpretation, but a previously handled sentence
      // must not ground a fresh implicit queue card by itself.
      found = words.find(text, 20);
      let verdict = finder.judge(found);
      // strong (shown on its own) only when the current words alone say so —
      // the earlier sentence may be about a verse that's already been shown
      if (verdict === 'strong' && finder.judge(words.find(text, 5)) !== 'strong') verdict = 'suggest';
      if (verdict === 'strong') {
        const f = found[0];
        const verseData = await getPassage(f.book, f.chapter, f.verse, undefined, quoteTranslation, { live: true });
        if (verseData) {
          console.log(`[Finder] ${verseData.reference} (${f.words} words, score ${f.score})`);
          return answer({ type: 'explicit', reference: { book: f.book, chapter: f.chapter, verse: f.verse, translation: quoteTranslation }, verseData, confidence: 0.9, source: 'finder' });
        }
      }
      if (verdict === 'suggest') {
        const done = await complete(found.slice(0, 3), 'what was said');
        if (done) return done;
      }
      if (verdict === 'suggest' && !req.body.ai) {
        // A second candidate must independently explain at least three
        // distinctive words and be almost as strong as the best result.
        // This avoids padding the queue with loosely related verses.
        const close = found.filter((f, index) => index === 0 ||
          (f.score >= found[0].score * 0.92 && f.words >= 3 && f.confidence >= 0.65)).slice(0, 2);
        return answer({ type: 'implicit', candidates: close.map(f => ({ book: f.book, chapter: f.chapter, verse: f.verse, confidence: Math.min(0.8, f.confidence) })), source: 'finder' });
      }
    }

    if (fast || interim) return answer({ type: 'none' });

    // ── LAYER 2 budget: free AI tiers have daily limits, and a long service
    // has thousands of sentences. Only sentences that sound like they involve
    // scripture (or long ones that might paraphrase it) go to the AI, at most
    // one every few seconds; named references and quotes never need it.
    // ai: the operator page's rolling window, already paced to the free
    // limits; anything else only when it sounds like scripture
    if (!req.body.ai && !SCRIPTURE_CUE.test(text) && text.trim().split(/\s+/).length < 14) return answer({ type: 'none' });
    if (Date.now() - lastAiCheck < (req.body.ai ? 2000 : AI_MIN_GAP_MS)) return answer({ type: 'none' });
    lastAiCheck = Date.now();

    // ── LAYER 2: Groq-first AI — implicit quotes, ambiguous speech, hard cases ──
    // The local word search's best guesses go along as hints: the AI then
    // confirms a real verse instead of recalling one from memory
    const hints = found.slice(0, 5).map(f => {
      const row = finder.verseText(f.book, f.chapter, f.verse);
      return row ? `${f.book} ${f.chapter}:${f.verse} — "${row}"` : null;
    }).filter(Boolean);
    const aiStarted = latency.now();
    let aiTimer;
    const deadline = new Promise(resolve => { aiTimer = setTimeout(() => resolve({ type: 'none', timedOut: true }), AI_DEADLINE_MS()); });
    let detection = await Promise.race([
      detectScripture(text, context, activeTranslation, hints, { timeoutMs: Math.max(500, Math.min(12000, AI_DEADLINE_MS() - 500)) }).catch(err => ({ type: 'none', error: 'AI detection failed: ' + err.message })),
      deadline,
    ]);
    clearTimeout(aiTimer);
    latency.record('server.ai.detect', latency.now() - aiStarted);
    if (detection.timedOut) {
      latency.fail('server.ai.detect', 'timeout');
      console.log('[Detect] AI detection timed out after ' + AI_DEADLINE_MS() + ' ms — failing closed');
      detection = { type: 'none', error: `AI detection timed out (${Math.round(AI_DEADLINE_MS() / 1000)} s) — nothing was shown from it; named references and quotes are still found locally` };
    } else if (detection.error) latency.fail('server.ai.detect', /timed out|timeout/i.test(detection.error) ? 'timeout' : 'error');
    if (!detection || typeof detection !== 'object') detection = { type: 'none' };

    if (detection.type === 'explicit' && detection.reference) {
      const { book: rawBook, chapter, verse, translation } = detection.reference;
      const book = normaliseBook(rawBook) || rawBook;
      const usedTranslation = translation || activeTranslation;

      // The local parser has already returned every citation it could hear.
      // An AI "explicit" answer without matching words in the current speech
      // is therefore an inferred guess, not a citation: reject it rather than
      // presenting a fabricated reference as a named verse.
      const localAiSupport = hasLocalVerseEvidence(text, { book, chapter, verse });
      if (!localAiSupport) return answer({ type: 'none' });
      detection.source = 'ai';
      detection.intent = 'inferred';

      if (!Number.isInteger(parseInt(chapter)) || !Number.isInteger(parseInt(verse)) ||
          isNaN(parseInt(chapter)) || isNaN(parseInt(verse)) ||
          parseInt(chapter) < 1 || parseInt(verse) < 1) {
        return answer({ type: 'none' });
      }

      const validation = validateReference(book, parseInt(chapter), parseInt(verse));
      if (!validation.valid) {
        if (validation.code === 'BOOK_NOT_FOUND') return answer({ type: 'none' });
        const near = navigation.nearest(validation.normalised || book, parseInt(chapter), parseInt(verse));
        if (contextIsCurrent && attention.isCurrent(heardAt)) attention.noteCandidates(near, heardAt);
        return answer({ type: 'implicit', source: 'nearest', candidates: near.map(n => ({ book: n.book, chapter: n.chapter, verse: n.verse, confidence: 0.55, snippet: n.why })) });
      }

      const start = parseInt(verse);
      const end = parseInt(detection.reference.verse_end);
      const verseEnd = end > start ? Math.min(end, start + 9) : undefined;
      const verseData = await getPassage(validation.normalised || book, parseInt(chapter), start, verseEnd, usedTranslation, { live: true });
      if (verseData) detection.verseData = verseData;
    }

    if (detection.type === 'implicit' && detection.candidates && detection.candidates.length) {
      // Keep genuine semantic paraphrases even when their wording differs
      // from the installed edition. Validate every reference, remove weak
      // duplicates and surface only the best AI suggestion for operator review.
      // Local evidence wins when available; otherwise the model's strongest
      // candidate may still be shown, but can never auto-push.
      const validCandidates = detection.candidates.filter(c => {
        const book = normaliseBook(c.book) || c.book;
        const chapter = Number(c.chapter), verse = Number(c.verse);
        const confidence = Number(c.confidence);
        return book && Number.isInteger(chapter) && chapter > 0 &&
          Number.isInteger(verse) && verse > 0 && confidence >= 0.7 &&
          validateReference(book, chapter, verse).valid &&
          hasLocalVerseEvidence(text, { book, chapter, verse });
      });
      const shortlist = validCandidates;
      const seen = new Set();
      detection.candidates = shortlist
        .sort((a, b) => Number(b.confidence) - Number(a.confidence))
        .filter(c => {
          const key = (normaliseBook(c.book) || c.book) + '|' + Number(c.chapter) + '|' + Number(c.verse);
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .slice(0, 1);
      if (!detection.candidates.length) return answer({ type: 'none' });
    }
    if (detection.candidates && detection.candidates.length) {
      const done = await complete(detection.candidates.map(c => ({ book: normaliseBook(c.book) || c.book, chapter: parseInt(c.chapter), verse: parseInt(c.verse) })), 'the AI');
      if (done) return done;
    }
    return answer(detection);

  } catch (err) {
    console.error('[Detect Error]', err.message);
    return answer({ type: 'none' });
  }
});

module.exports = router;
