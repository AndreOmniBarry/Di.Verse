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

function reset() {
  book = null;
  bookAt = 0;
  candidates = [];
  candidatesAt = 0;
  latestEventAt = 0;
}

module.exports = {
  normaliseHeardAt, observe, isCurrent, noteBook, pendingBook, clearBook,
  noteCandidates, completes, pending, _reset: reset
};
