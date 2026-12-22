# P0: scripture accuracy

Branch `claude/critical-reliability-v1.12.1`, from `integration/v1.12.1-rc`
at `691d653`. Release standard: show nothing rather than the wrong scripture.

## Root causes

| Defect | Root cause (691d653) |
|---|---|
| Rejected references shown ("Malachi 3:8 is not the passage") | `routes/detect.js` took the parser's first reference as the answer and put the others in `also`. Nothing read what the preacher said *about* a reference. |
| Corrections ignored ("Not John 3:16; I mean John 3:17") | Same cause. John 3:16 came first, so it became the primary. |
| Rejected references stayed in the queue | No retraction existed. Once a card was queued, later speech could not remove it. |
| A late Whisper result could bring a rejected verse back | Stale results were kept as queue suggestions, but no record of rejections existed to check them against. |
| Auto-push trusted confidence alone | `public/operator/index.html` auto-pushed parser, quote, finder and attention results at confidence ≥ 0.93, interim captions included. Quote corrections are issued at 0.93–0.95. |
| Memory carried across listening sessions | No way to reset cross-utterance memory when listening restarted. |
| Spoken punctuation ("chapter eight, verse twenty-eight.") | Already fixed in the RC (`3f4babc`). Verified by the conformance tests; no change made. |

## What changed

### `services/parser.js`
`scan()` returns every reference occurrence with its token position. `parseAll()` and `parse()` are built on it, and their output is unchanged: all 246 existing tests still pass.

### `services/intent.js` (new)
A deterministic, local classifier. Each reference is classified from the words around it, never from a "not" somewhere nearby.

| Intent | Example | Effect |
|---|---|---|
| `cited` | "Turn to John 3:16." | actionable |
| `rejected` | "It is not Revelation 1:6", "Malachi 3:8 is not the passage", "Hebrews 7:3 is also wrong", "rather than John 3:16" | retracted |
| `corrected` | "John 3:16, sorry, I mean John 3:17", "… Romans 8:28 instead" | the earlier one is retracted |
| `mentioned` | "some people quote Jeremiah 29:11", "last week we read …", "for example …" | queue-only |
| `uncertain` | "I'm not saying Romans 8:28 is wrong" | queue-only |

Further rules:
- **Scoping.** Pre-negation does not cross a comma ("Fear not, Isaiah 43:1" is a citation). "not only … but also" and "is not just a verse" are citations.
- **Anaphora.** "That is not the passage", "scratch that" and similar, said with no reference of their own, retract what was cited just before: earlier in the same text, or else the previous utterance's cited references from the last 30 s.
- **Repeats.** The same reference said twice takes what was said about it last.

### `services/attention.js`
- `noteCited` and `recentCited` record what was last cited.
- `noteRejected` and `isRejected` record rejections by speech time. A result for words heard at or before a rejection cannot bring that verse back. Citing it again later works.
- All of this is cleared by `_reset`.

> **Superseded earlier in v1.12.2:** auto-push was removed completely. There is no auto-push control, state, saved preference or server `autoPushEligible` flag; every detection (explicit, implied, story, AI, spoken cue or edition request) only enters the operator review queue, and only an explicit operator action projects. The text below is kept as history.
>
> **Changed again in v1.12.2 (live intelligence):** automatic display is back under a much stricter rule, decided by the server (`services/confidence.js`), with an operator switch beside Push. Only a verse given to the church to follow, or a spoken instruction about the verse on screen, may go up by itself. See [LIVE_INTELLIGENCE_v1.12.2.md](LIVE_INTELLIGENCE_v1.12.2.md).

### `routes/detect.js`
- `POST /api/detect/reset` resets memory only. The Operator calls it on Start listening.
- **Parser layer.** Only `cited` references are actionable, in spoken order. Mentioned and uncertain references become queue candidates. If nothing is cited, the answer is `none`, or an `implicit` queue-only suggestion.
- **`retract`.** Validated references `{book, chapter, verse, reference}` that this speech rejected or corrected. Sent for final, non-AI speech only.
- **Every answer, whatever layer produced it.** References that a newer rejection covers are filtered out.
- **`intent`.** `cited` for a named reference, `assembled` for a book joined with numbers heard later, `inferred` for quote, finder, attention and AI results.
- **`autoPushEligible`.** Set on explicit results only. It is true only when all of these hold: the source is the parser, the intent is `cited` or `assembled`, there is one reference (no `also`, candidates or alternatives), the utterance has no rejection, correction or mention, the speech is final, it is not an AI window, and it is current (not stale).
- **Dangling book.** A book named without numbers is not remembered when its sentence holds a negation or rejection phrasing ("not the book of Romans"). It therefore cannot be joined with numbers said next.
- **Failure.** If classification throws, it fails closed: nothing is retracted and nothing is eligible.

### `public/operator/index.html`
- Auto-push requires `detection.autoPushEligible === true`, in addition to the existing rules. Those are: off by default, the 0.93 threshold, the stale guard, `holdBack` and the re-hearing conflict check.
- `retractSpoken()` removes speech-sourced queue cards for retracted references. Typed cards, story cards and translation cards stay. It clears the pending "just named" reference and writes a transcript note. If the verse is **on screen**, it raises an alert and never clears the screen on its own.
- References said in one sentence wait in the order they were said, first on top, so Enter follows spoken order. This holds whether they arrive together (`also`) or one at a time as interim captions grow. Before this change the first was auto-pushed, which hid the ordering problem.
- An interim caption queues its verse. The finished sentence, if it is eligible, then puts that verse up once. Before this change the per-utterance duplicate check dropped it.
- Start listening calls `/api/detect/reset`.

## Tests

| Suite | Result |
|---|---|
| `test/scripture-arbitration.test.js` (new, 23 tests, route level) | 23/23 pass. Against 691d653, 10 of the original 22 fail. |
| `test/scripture-conformance.test.js` (imported unchanged from `assistant/scripture-conformance-v1.12.1`) | 7/7 pass. Against 691d653, 4 fail. |
| `test/intent.test.js` (new, 7 tests, classifier corpus) | 7/7 pass |
| `npm test` (full) | see the final report |
| `test/browser/scripture-arbitration.js` (new, Operator page) | 8/8 checks: auto-push gate, interim, two references, correction, retract (typed card kept), on-screen alert, late result |
| `npm run test:browser` (full gate, new suite added) | see the final report |

No existing assertion was weakened. Two existing tests caught over-strict behaviour while this was being built, and in both cases the code was changed, not the test:

- `transcribe.test.js` expects an exact `{type:'none'}` response. The flag is now set on explicit results only.
- `test/browser/listening.js` expects a book followed by its numbers to auto-push. `assembled` references are now eligible, and a negated book is never remembered.

**One existing expectation was changed, and it needs your sign-off.** In `test/browser/screen-guard.js`, "turn with me to Philippians 4:13 and then read Isaiah 40:31", spoken as growing interim captions, used to expect each reference to go to screen in turn, ending on Isaiah 40:31. That contradicts the spec: interim captions never auto-push, and several references in one breath wait for the operator (scenario 5). The expectation is now:

- the screen stays as it was (Romans 8:28);
- a new assertion requires both references in the queue, Philippians first.

The new assertion found the interim ordering defect above, which was then fixed.

## Known limits and owner decisions

1. **Navigation cues still auto-push when auto-push is on.** Examples: "next verse", "verse 17", reading on (`handleDetection`, navigate branch). They are not explicit references, so the eligibility rule does not cover them. They already have their own guards: deferred while interim, stale ones ignored, and a maximum age. Changing this would alter an existing feature, so **I left it for the owner to decide.**
2. **The classifier is English and phrase-based.** Phrasings it does not know fall back to `cited`, as in 691d653. The failure mode is therefore the old behaviour, not a new error. Examples: "Not, John 3:16" (a comma stutter), and negation more than three filler words from the reference.
3. **Anaphoric retraction relies on memory of the last 30 s.** A "that is not the passage" more than 30 s after the citation retracts nothing.
4. **Rolling-AI windows are queue-only, as before.** They neither emit nor act on `retract`.
5. **Not run:** physical microphone, PC 2 and projector. These need the owner's workstation.
