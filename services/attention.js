// Cross-utterance context for live scripture detection.
//
// A book named without chapter/verse can be completed by the next utterance;
// an invalid reference can be checked against the words that follow. These
// memories are ordered by when the words were heard, not when an ASR request
// happened to finish. This prevents a late Whisper result from overwriting or
// consuming context created by newer captions.
//
// heardAt is supplied by the listening client. If absent/invalid or outside a
// generous clock-skew window, use server time so older clients remain safe.
const BOOK_MS = 20000;
const CANDIDATES_MS = 30000;
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

let book = null, bookAt = 0, candidates = [], candidatesAt = 0;
let latestEventAt = 0;

function normaliseHeardAt(value, now = Date.now()) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0 || Math.abs(now - n) > MAX_CLOCK_SKEW_MS) return now;
  return n;
}

function timeOf(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : Date.now();
}

// Call once, as soon as a detection request arrives. The return value tells
// whether this request is in speech-time order. Stale requests may still be
// parsed as explicit references, but cannot mutate cross-utterance context.
function observe(heardAt) {
  const at = timeOf(heardAt);
  if (at < latestEventAt) return false;
  latestEventAt = at;
  return true;
}

function isCurrent(at) {
  return at >= latestEventAt;
}

function noteBook(name, heardAt) {
  const at = timeOf(heardAt);
  if (!name || !isCurrent(at) || at < bookAt) return false;
  book = name;
  bookAt = at;
  return true;
}

function pendingBook(heardAt) {
  const at = timeOf(heardAt);
  return book && isCurrent(at) && at >= bookAt && at - bookAt < BOOK_MS ? book : null;
}

function clearBook(heardAt) {
  const at = timeOf(heardAt);
  if (!isCurrent(at) || at < bookAt) return false;
  book = null;
  bookAt = 0;
  return true;
}

function noteCandidates(list, heardAt) {
  const at = timeOf(heardAt);
  if (!Array.isArray(list) || !isCurrent(at) || at < candidatesAt) return false;
  candidates = list.map(c => ({ book: c.book, chapter: c.chapter, verse: c.verse }));
  candidatesAt = at;
  return true;
}

// The first of refs that completes a pending reference, or null. A result
// heard before the uncertain reference cannot consume it, even if returned
// later by a slower recognition provider.
function completes(refs, heardAt) {
  const at = timeOf(heardAt);
  if (!isCurrent(at) || !candidates.length || at < candidatesAt || at - candidatesAt > CANDIDATES_MS) return null;
  for (const r of refs || []) {
    if (candidates.some(c => c.book === r.book && c.chapter === r.chapter && c.verse === r.verse)) {
      candidates = [];
      candidatesAt = 0;
      return r;
    }
  }
  return null;
}

function pending(heardAt) {
  const at = timeOf(heardAt);
  return isCurrent(at) && candidates.length && at >= candidatesAt && at - candidatesAt <= CANDIDATES_MS
    ? candidates.slice()
    : [];
}

// What was cited and what was rejected, by speech time. A result heard
// before a rejection (a slow Whisper result for earlier words) must not bring
// the rejected reference back; the preacher citing it again later still can.
const CITED_MS = 30000;
let cited = [], citedAt = 0;          // the last utterance's cited references
const said = new Map();               // "Book c:v" → { rejectedAt, citedAt }
const refKey = r => `${r.book} ${r.chapter}:${r.verse}`;

function noteCited(list, heardAt) {
  const at = timeOf(heardAt);
  if (!Array.isArray(list) || !list.length || !isCurrent(at) || at < citedAt) return false;
  cited = list.map(r => ({ book: r.book, chapter: r.chapter, verse: r.verse }));
  citedAt = at;
  for (const r of cited) { const e = said.get(refKey(r)) || {}; if (!(e.citedAt > at)) said.set(refKey(r), { ...e, citedAt: at }); }
  return true;
}

// The references cited just before this utterance (for "that is not the
// passage" with no reference of its own)
function recentCited(heardAt) {
  const at = timeOf(heardAt);
  return cited.length && at >= citedAt && at - citedAt <= CITED_MS ? cited.slice() : [];
}

function noteRejected(list, heardAt) {
  const at = timeOf(heardAt);
  for (const r of list || []) {
    const k = refKey(r), e = said.get(k) || {};
    if (!(e.rejectedAt >= at)) said.set(k, { ...e, rejectedAt: at });
    if (cited.some(c => refKey(c) === k) && at >= citedAt) cited = cited.filter(c => refKey(c) !== k);
  }
  if (said.size > 500) said.delete(said.keys().next().value);
}

// Rejected by speech heard at or after this result's words, and not cited
// again since
function isRejected(r, heardAt) {
  const at = timeOf(heardAt);
  const e = r && said.get(refKey(r));
  return Boolean(e && e.rejectedAt && at <= e.rejectedAt && !(e.citedAt > e.rejectedAt));
}

function reset() {
  cited = [];
  citedAt = 0;
  said.clear();
  book = null;
  bookAt = 0;
  candidates = [];
  candidatesAt = 0;
  latestEventAt = 0;
}

module.exports = {
  normaliseHeardAt, observe, isCurrent, noteBook, pendingBook, clearBook,
  noteCandidates, completes, pending, noteCited, recentCited, noteRejected, isRejected, _reset: reset
};
