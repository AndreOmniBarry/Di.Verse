# v1.12.1: integration verification, sermon-note projection audit, end-to-end tracing

**Integration commit verified:** `a840651073f2541dac618a3d803e194b5dc3460a` (`integration/v1.12.1-audio-reference`), in its own detached worktree. No existing working tree was switched or changed. The Bible database used is a copy of the development checkout's file, and no seed or import was run.

**Fixes and tests:** branch `claude/projection-quality-v1.12.1`, based on `a840651`. Nothing is merged or published. The parser, navigation and attention services are **not** modified.

## Part 1: integration verification on `a840651`

**Commands:** `npm test`, then `npm run test:browser`, run from the integration worktree. Node 22.23.5, Playwright 1.63.0 with headless Chromium. Six public-domain editions are present: KJV, ASV, YLT, BBE, BSB, WEB.

| Suite | Result |
|---|---|
| `npm test` | 234 tests: **230 passed, 1 failed, 3 skipped** (exit 1); on the fix branch: 236 tests, 232 passed, 1 failed (the same test 87), 3 skipped |
| `npm run test:browser` | **6 passed, 1 failed** (exit 1): listening ✗; mic-lifecycle 56/56, regression 17, screen-guard, sermon-virtualset, setup-database 20 and translations 50 all pass |

**New ordering tests:**
- **Passing:** attention-ordering tests 37 to 42 (`test/attention.test.js`), and "late navigation is marked stale, and rolling AI cannot issue translation commands".
- **Failing:** delayed-reference route test 87, "late recognition cannot replace a newer pending book reference".

**Skipped:**
- full 57-edition catalogue check: run through `scripts/qa-full-catalogue.js`;
- spoken-catalogue check: needs the full library;
- modern-wording test: the runner's disposable copy keeps only KJV, ASV, YLT and BBE.

**Environment limits:**
- no real microphone, captions or Whisper service (all simulated);
- no vMix;
- no licensed library.

### Failure 1: route test 87 (two causes)

1. **Test clock.**
   - The test's synthetic speech times start at "file load + 1 s".
   - Earlier tests in the same file send requests without `heardAt`, which the server stamps with its own time.
   - By test 87 the server's latest event time is about 1 s later than the test's "newer" book request, so that request is already stale (`stale: true`), Hebrews is never remembered, and the numbers come back `none`.
2. **Product defect (parser).** Run alone, the join works but returns **Hebrews 12:1**. "Chapter twelve verse seven**.**" loses its verse because of the punctuation defect below. The test would fail even with its clock fixed.

### Failure 2: listening suite

- **What happens:** the second listen hears "turn with me to Romans 8:28" correctly, but the result is labelled "Earlier speech result — kept in the queue", so nothing is projected.
- **Cause:** a second listen re-transcribes the *same* unclear sentence. Its `heardAt` (end of that audio) is necessarily earlier than the caption request that triggered it, so the new speech-time ordering always marks it stale. The second-listen correction can no longer reach the screen.
- **Proposed minimal correction** (operator and detection contract, to agree with the detection owner): send the second listen with the triggering request's `heardAt`, since it is the same utterance. Newer speech still wins.

### P0 defect for the parser owner: sentence punctuation changes the verse

`normaliseNumbers` (`services/parser.js`) splits on whitespace only, so a number word followed by punctuation is not converted. Whisper punctuates almost every sentence.

| Text (as Whisper writes it) | `/api/detect` result | Should be |
|---|---|---|
| "Turn to John chapter three verse sixteen." | John 3:1 (parser, explicit) | John 3:16 |
| "Romans chapter eight verse twenty eight." | Romans 8:20 | Romans 8:28 |
| "Romans chapter eight, verse twenty-eight." | Romans 8:1 | Romans 8:28 |
| the same without the full stop | correct | |

These come back at parser confidence, which clears the auto-push threshold, so the wrong verse can be projected.

**Proposed minimal correction:** in `normaliseNumbers`, treat trailing `.,;:!?` as separate tokens, and split hyphenated compounds inside the inner loop as well as for the first word. Add route tests with punctuated, hyphenated number words.

## Part 2: sermon-note and projection audit

**Method:** a real projection page at 1920×1080 and 3840×2160. For each layout, with a short and a long verse and a long title and point, the test measured the bounding boxes of the note card against the scripture reference, the scripture text and the squeeze camera window.

| Question | Finding on `a840651` | Correction on the branch | Test |
|---|---|---|---|
| Can a note obscure scripture? | **Yes**, in every layout except lower third. A long title covered 18–29% of full-screen text, the reference and 6–18% of the text in cinematic, the reference area in squeeze, and 15–21% of split text; also the squeeze camera window. Separate API actions did not give separate visual space. | `layoutNote()` reserves the note's space: the scripture is fitted below it in full screen and cinematic; in squeeze and split the note sits at the top of the scripture column and the panel starts below it. The camera window is never moved (vMix positions the camera there). | `sermon-virtualset`: no overlap of reference, text or camera, 5 layouts × 2 verses × 2 notes, 1080p and 4K, also after a new verse is pushed under the note |
| Text sizing at projection resolution | **Unbounded**: a long note (its heard wording, up to 1000 characters, when there is no display wording) made a 1272 px card on a 1080 px screen. | Type shrinks to fit 30% of the screen height; at the smallest readable size, whole lines with an ellipsis. The full wording stays on the Operator page. | `sermon-virtualset`: 1000-character note, card ≤ 35% of the height, clear of scripture |
| Can a note persist longer than intended, or reappear after refresh or reconnection? | **Yes, after a restart.** A saved scripture screen expires after 30 minutes, but a saved note did not: a point left "until hidden" reappeared on every screen at the next start, even days later. Within a running service, refresh and reconnect replay correctly, and a title comes back only for its remaining time. | Saved note expires with the saved screen after 30 minutes; a restart during the service still restores both. | `test/note-persistence.test.js` (two-hour-old note not replayed; one-minute-old restored) |
| Do approval, display and removal stay in step between operator and projection? | **No.** After an Operator reload the page showed no note on air and **Hide could not be used** (only Clear removed it). A second Operator page never knew. After Clear, the indicator kept showing a note that was gone. `window.sermonScreen` existed but was never called. | Server sends `NOTE_STATE` to operator pages on every note change, Clear and connect. The indicator follows it, and Hide always works. | `sermon-virtualset`: reload keeps the indicator and Hide removes the note; a second page agrees; Clear clears both |
| A scripture push during an active note | Predictable: the note stays (it's its own layer) and the verse changes. On `a840651` the new verse appeared under the note. | With the layout fix, the new verse is fitted clear of the note. | covered by the overlap test ("after a new verse under the note") |
| Can a title replace a scripture reference? | Not by replacement: showing or hiding a note never sends CLEAR or changes the scripture (existing route tests). It only *covered* it, as above. | as above | existing `presentation-routes.test.js` |

**Found while tracing, scripture safety (fixed):**
- **What happens:** the rolling AI window (`sendAI`) rechecks the last few sentences together. If it holds an older named reference and a newer one, the server's parser returns the first, older one as source `parser` at confidence 0.97.
- **Why it reached the screen:** the Operator page auto-pushed it, although its own code says rolling-window finds wait in the queue. It passed no speech time, so the screen-change guard was skipped.
- **Observed:** after "turn with me to Ephesians 2:8", John 3:16 (said earlier) replaced it 3 ms later.
- **Correction:** rolling-window results are queue-only.
- **Tests:** `screen-guard` ("the rolling AI window does not replace the newer verse with an older one") and `mic-lifecycle` ("spoken-reference-pushed-once-not-replaced").

**Not changed (noted):**
- Editing a note's wording while it is on air does not update the projection until it is shown again.
- A note shown "until hidden" stays over later songs and scripture until Hide or Clear.

## Part 3: end-to-end correlation

**Design:**
- **Trace ID:** one per spoken result that is pushed, or per manual push. It is carried in the push body (`trace: { id }`), forwarded by `/api/push` to every screen, and acknowledged by each screen once painted (`RENDER_ACK`: two animation frames after handling).
- **Timestamps:** taken on the Operator page's clock.
- **Screens:** each reports only its own receive-to-paint duration, so a screen computer with a different clock (the vMix PC) cannot distort totals.
- **Stored data:** in memory only, IDs and milliseconds; no audio, no wording, no references. `DiVerseTraceLog()` on the Operator page, `DiVerseRenderLog()` on the projection, and `e2e.*` in `DiVerseLatencyReport()`.
- **Replay:** the server never saves or replays a trace ID, so a reconnecting screen cannot acknowledge an old push.

| Stage | Field | Source |
|---|---|---|
| Speech received | `heard` | the sentence's `heardAt`: end of audio for Whisper, request time for captions |
| Transcription completed | `transcribed` | caption final, or Whisper reply |
| Detection sent / completed | `detectSent` / `detected` | `/api/detect` request / answer |
| Verse retrieval completed | part of `detected` | retrieval happens inside `/api/detect`; separating it needs the detection owner to return its own timing (proposed: `timing: { parseMs, lookupMs }` in the response) |
| Push initiated / acknowledged | `pushStart` / `pushAck` | `/api/push` request / answer |
| Projection received → painted | `screens[].paintMs` | the projection's own clock |
| Painted, as seen by the operator | `screens[].afterPushMs`, `afterSpeechMs` | acknowledgement arrival |

**Measured** (headless Chromium, local server, `mic-lifecycle`):

| Measurement | Result |
|---|---|
| Push → painted (20 pushes) | median 23 ms, p95 42 ms |
| Screen receive → painted | median 16 ms, p95 32 ms |
| Spoken reference, one trace | heard 0, transcribed 3, detection sent 3, completed 10, push 12, acknowledged 18, painted 33 ms |

**Tests** (`mic-lifecycle`):
- `trace-push-to-painted`: the same IDs on operator and screen;
- `trace-speech-to-painted`: all stages present and in order;
- `trace-holds-no-wording`.

## Proposed corrections not made here (owners)

| Area | Correction | Owner |
|---|---|---|
| `services/parser.js` | Punctuation-safe `normaliseNumbers` (P0, above) | parser |
| Second listen | Same-utterance `heardAt` for the focus request, or treat focus results as current for their own sentence | operator + detection |
| `test/natural-detect-route.test.js` test 87 | Derive the synthetic speech time from the server's latest observed time, not file-load time; assert 12:7 only once the parser fix lands | detection |
| `/api/detect` | Optional `timing` in the response, for the verse-retrieval stage | detection |

## Evidence

All under `docs/qa/evidence/projection-v1.12.1/`:
- the integration run's `npm test` and browser logs;
- the new tests run against unmodified `a840651` (failing);
- the same tests on this branch (passing).
