> **Historical source-branch report — superseded for current v1.12.1 release acceptance.** This document records the earlier `integration/v1.12.1-rc` integration work and its evidence. The active compatibility candidate is now [PR #29](https://github.com/AndreOmniBarry/Di.Verse/pull/29) on `integration/compatibility-v1.12.1`. For current OS/browser support, packaging evidence, the patched `ws` dependency and the owner acceptance gates, use [`V1_12_1_COMPATIBILITY_MATRIX.md`](V1_12_1_COMPATIBILITY_MATRIX.md) and [`OWNER_RUN_ON_MAC.md`](OWNER_RUN_ON_MAC.md). Do not treat the historical test totals or dependency statement below as results for the current candidate.

---

# Di.Verse v1.12.1: integration, accuracy and release readiness

**Branch:** `integration/v1.12.1-rc`. Nothing is merged, installed or published.

**Source branches, kept as they are:**
- `claude/audio-operator-reliability-v1.12.1` (`0e09a51`)
- `claude/projection-quality-v1.12.1` (`fa7e2ae`)

**How this was done:**
- Every command ran in separate worktrees.
- The original Bible database was only read, to make a fresh copy with `sqlite3 .backup`. No seed or import was run.
- No dependency changed.

## 1. Integrated commits

`release/v1.12.0-rc2` (`df756d8`), then:

| Range | Commits | What |
|---|---|---|
| `9c16864` … `0e09a51` | 5 | Audio pipeline and operator reliability: worklet cut at a breath with pre-roll, caption fragments, caption restart gaps, hung and stale Whisper requests, translation pending reference (`docs/qa/AUDIO_OPERATOR_RELIABILITY_V1_12_1.md`) |
| `850dcb7` … `a840651` | 16 | Speech-time (`heardAt`) ordering of reference context; stale results queue-only; the rolling AI cannot change translation (from `chatgpt/reference-arbitration-v1.12.1`, refined) |
| `75561fa` … `fa7e2ae` | 6 | Sermon notes kept clear of scripture in every layout, note expiry and operator sync, rolling-AI finds queue-only, end-to-end traces (`docs/qa/V1_12_1_INTEGRATION_AND_PROJECTION_AUDIT.md`) |
| `3f4babc` | 1 | **P0 parser:** punctuated and hyphenated spoken numbers |
| `dc52bb1` | 1 | Second listen keeps its sentence's speech time |
| `ceee78a` | 1 | Whisper re-hearing the captions' words cannot replace their verse (2 December) |
| `875c8d3` | 1 | Session report: success counts only verses that stood on screen |
| `8b4b3d6` | 1 | A queued disagreement is not the target of an edition request |

## 2. Ancestry and integration decisions

**Ancestry:**
- The history is linear: `df756d8` → audio branch `0e09a51` → `a840651` → projection branch `fa7e2ae`.
- `merge-base(audio, projection)` is `0e09a51`: the audio branch is an ancestor of the projection branch, which therefore already contains it.
- `chatgpt/reference-arbitration-v1.12.1` (`0bac069`, based on rc2) entered at `850dcb7` and `1615503`, and was refined after that.
- `public/operator/index.html` changed in all three workstreams, but each one was built on top of the one before. There was nothing left to merge.

**Decisions:**
- **Authoritative base:** `fa7e2ae`, the superset. `integration/v1.12.1-rc` was branched from it. No cherry-pick and no merge.
- **Semantic review of the overlapping operator areas:**
  - captions and Whisper orchestration, queue ordering, cue freshness;
  - translation switching, note state, traces, startup and session recovery.

  This review found one interaction, fixed in `8b4b3d6` (§3, item 5).
- **Ownership:** the parser fix (`services/parser.js`) was authorised by this assignment. Navigation and attention were not changed.

## 3. Defects resolved

Each defect has a test that fails without the fix. The logs are in `docs/qa/evidence/rc-v1.12.1/`.

### 1. P0: sentence punctuation and hyphens changed the verse (`3f4babc`)

**Cause:** `normaliseNumbers` split on whitespace only. So:
- "verse sixteen." was not converted, and the reference pattern read only "1";
- "twenty-eight" was not read at all.

The wrong verse came back at parser confidence (0.95), above auto-push (0.93).

**Fix:**
- Sentence punctuation at the end of a word becomes its own token. It still ends a number, so "twelve, seven" stays 12 and 7.
- This happens only before a space or the end, so `8:28`, `3.16` and `16-18` are untouched.
- A hyphen joins two words only when both are cardinals.

| Said (as Whisper writes it) | Before | After |
|---|---|---|
| Turn to John chapter three verse sixteen. | John 3:1 | John 3:16 |
| Romans chapter eight verse twenty eight. | Romans 8:20 | Romans 8:28 |
| Romans chapter eight, verse twenty-eight. | Romans 8:1 | Romans 8:28 |
| Romans chapter eight; verse twenty-eight; | Romans 8:1 | Romans 8:28 |
| Isaiah chapter fifty-nine verse nineteen? | none | Isaiah 59:19 |
| Psalm one hundred and nineteen, verse one hundred and five. | Psalms 119:100 | Psalms 119:105 |
| John three sixteen to eighteen. | John 3:16 | John 3:16-18 |
| Chapter twelve verse seven. (Hebrews in context) | Hebrews 12:1 | Hebrews 12:7 |
| He was twenty-eight years old. / It was a one-off. | none | none |

**Ambiguous forms stay queue-only:**
- a number pair without "verse" ("Hebrews twelve, seven.", "Romans eight twenty-eight.");
- a chapter-only reference ("Romans 8 that …").

These stay at 0.88–0.90, below auto-push (tested).

**Tests:**
- `test/parser.test.js`: 5 new tests, which fail on `fa7e2ae`.
- `test/natural-detect-route.test.js`: a Hebrews-context route test.

**Route test 87:**
- **Cause:** its speech times came from file load, which fell behind the server's own stamps for earlier requests.
- **Fix:** the times now start after those stamps.
- **Assertion:** Hebrews 12:7, unchanged; it now passes.

### 2. Second listen could never correct its own sentence (`dc52bb1`)

**Cause:** Whisper re-hears the garbled sentence, so its audio necessarily ended before the caption request that asked for it. Speech-time ordering therefore marked the correction stale.

**Fix:**
- Caption sentences record when they began (their first caption result).
- If the last chunk ended after that, it is the same sentence and carries that sentence's speech time.
- An older chunk keeps its own, older time.

**Tests:**

| Test | Result |
|---|---|
| the same sentence is corrected on screen | ✓ (fails on `fa7e2ae`) |
| an older sentence's audio does not replace newer scripture | ✓ |
| a late answer does not replace scripture said after it | ✓ |
| `listening` suite | passes (failed on `a840651` and `fa7e2ae`) |

A naive "always use the trigger's time" rule fails the older-sentence test (mutation log).

### 3. 2 December: Whisper re-hearing replaced a correct verse automatically (`ceee78a`)

**Reproduced:** the captions put Isaiah 59:19 (or Hebrews 12:7) up. Then Whisper re-heard the same audio:
- as a double-check;
- as a caption-gap check (that day had six caption rebuilds);
- or as a second listen.

It read Isaiah 59:9 (or 1 Timothy 2:7) and auto-pushed it over the correct verse. Its speech time was newer than the push, so the screen-change guard let it through.

**Fix:**
- A Whisper result for captioned audio is a re-hearing, with that audio's time span.
- If the captions' last verse is on screen and was heard inside that span, a different reference goes to the queue with a note.
- What only Whisper heard still goes up. Agreement pushes nothing again.

**Tests:** all `screen-guard`, all failing before the fix:
- `double-check: Isaiah 59:9 does not replace Isaiah 59:19`
- `gap: 1 Timothy 2:7 does not replace Hebrews 12:7`
- `focus: …`

**Luke 9:56 shown repeatedly:**
- **Cause:** the quotation finder matches the preacher's repeated wording ("not come to destroy men's lives, but to save them": quote, 0.92).
- **Behaviour:** a quotation waits in the queue (auto-push needs 0.93) and keeps one card however often it is said (`screen-guard` test).
- The report now lists such repeated suggestions.

**Not confirmable here:** the 2 December session file stays on the church Mac (not touched). The mechanisms above are the ones in the code that produce exactly those sequences, and each is reproduced by a test. The report now records which path heard each verse (§3, item 4), so the next session report can confirm the cause.

### 4. Session report showed 100 % success and 0 false alarms (`875c8d3`)

**Cause:**
- **Success:** every speech push, divided by speech pushes plus typed verses.
- **False alarm:** only a Clear within 5 s of an automatic push.

So a wrong automatic verse that was then replaced or corrected counted as a success.

**Now** each verse speech put up by itself is judged by what the screen did next. It is not a success if it was:

| Outcome | Rule |
|---|---|
| cleared | within 5 s |
| corrected by the operator | within 30 s, back to the verse before it or to another verse of the same chapter |
| replaced | an automatic push that replaced a different speech verse within 10 s; listed as "disputed" |

Each counts once.

**Report changes:**
- Pushes record which path heard them (`captions`, `whisper`, `focus`, `check`, `gap`, `interim`) and what read them (`parser`, `quote`, `cue`, and so on), as short labels.
- **Privacy is unchanged:** no audio, and no wording unless the operator opts in.

**Test:** `test/session-report-outcomes.test.js` replays the 2 December shape. The old rule reads 100 % / 0; the new one reads 71 % with 1 false alarm, 1 disputed, and Luke 9:56 (4×) listed.

**Existing test change:** the report test in `test/server.test.js` now expects 33 % instead of 67 %. Its second automatic verse was cleared at once, so it did not stand.

### 5. A queued disagreement became the target of an edition request (`8b4b3d6`)

Found in the integration review. After item 3 queued Whisper's 59:9, "in the ASV" switched that queue card instead of re-showing 59:19 on screen. That is the translation defect fixed earlier in v1.12.1, coming back by another route. The `screen-guard` test fails without the guard.

## 4. Remaining limitations

- **Short sentences:** for a very short sentence whose first caption result arrives after its audio chunk has ended, the second listen keeps the chunk's own time. The correction then waits in the queue instead of projecting. This fails safe.
- **Re-hearing window:**
  - The disagreement rule compares with the *last* verse speech put up, and only while it is still on screen.
  - A Whisper reading that disagrees with an earlier caption verse in the same audio, while a newer verse is on screen, is already stopped by the screen-change guard.
  - A legitimately different reference that only Whisper caught inside the same audio as a caption verse waits in the queue.
- **Report heuristics:**
  - "Corrected" covers a return to the previous verse or the same chapter. Operator corrections to another chapter are not detected.
  - "Replaced" can flag a preacher naming two references within 10 s; it is listed as "disputed", not as a false alarm.
  - The report cannot know which verse was meant.
- **Interim captions:** an interim number that is still growing ("verse nine…" before "teen") can be checked once it has been steady for 500 ms. Unchanged in this release; worth watching in the hardware run (H4/H5).
- **Not changed (from the projection audit):**
  - editing a note on air needs Show again;
  - a note shown "until hidden" stays over later scripture.
- **No real hardware in this environment:** all microphone, caption and Whisper paths are simulated (§7).

## 5. Full regression

**Run:**
- Code at `8b4b3d6`; the run commit `c970adc` adds only the unit-test log.
- Node 22.23.5, Playwright 1.63.0, headless Chromium.
- The database is a fresh `sqlite3 .backup` copy of the development database:
  - integrity check `ok`;
  - KJV, ASV, YLT, BBE, BSB, WEB;
  - the unit runner makes its own disposable copy, and every browser suite copies it again.

**Database checksums:** taken before and after the run, unchanged (`docs/qa/evidence/rc-v1.12.1/db-checksums-after.txt`). The original database was never written.

| Gate | Result |
|---|---|
| `npm test` | **246 tests: 243 passed, 0 failed, 3 skipped** (exit 0); on `fa7e2ae`: 236 tests, 1 failed |
| `npm run test:browser` | **7 of 7 suites passed** (exit 0); on `fa7e2ae`: `listening` failed |
| listening | passed (second listen corrects its sentence) |
| mic-lifecycle | passed, 60/60 + 4 measurements |
| regression | passed |
| screen-guard | passed: freshness, rolling AI, 3 second-listen cases, 3 re-hearing disagreements, Whisper-only, agreement, edition after a disagreement, repeated quotation |
| sermon-virtualset (projection and sermon-note layouts, 1080p/4K, sync) | passed |
| setup-database | passed |
| translations | passed |

**Specific suites, all inside the gates above:**
- worklet: `test/worklet.test.js`;
- translations persistence: `test/translation-persistence.test.js`;
- note persistence: `test/note-persistence.test.js`;
- session report: `test/session-report-outcomes.test.js`, `test/diagnostics.test.js`;
- vMix ES5: `test/vmixCompat.test.js`.

**The three skips, documented and unchanged:**
1. `every installed edition passes the ten catalogue checks`: full library, run through `scripts/qa-full-catalogue.js` on the owner's Mac.
2. `all locally installed translations are recognised and loaded from spoken references`: needs the full library.
3. `modern (NIV-style) wording finds the verse too`: no modern edition in the disposable copy.

No unexplained failures.

**Evidence** (`docs/qa/evidence/rc-v1.12.1/`):
- `npm-test.log`, `browser-tests.log`, `browser-summary.json`, `mic-lifecycle-results.json`;
- before and mutation logs for each new test.

A first full run was stopped and discarded: it overlapped a later edit, and the two runs wrote to the same log. The results above are from a clean run on its own.

## 6. Performance measurements

All measured in headless Chromium against a local server, with simulated captions and Whisper (the `mic-lifecycle` suite, 2026-12-03 run). These are pipeline figures, not church hardware.

| Stage | Median | p95 |
|---|---|---|
| Microphone start → ready | 18 ms | 34 ms |
| Microphone start → first audio | 101 ms | 126 ms |
| Caption final → detection answer (`detect.captions`) | 22 ms | 29 ms |
| Interim detection | 8 ms | 53 ms |
| Whisper detection / second-listen detection | 12 / 14 ms | 27 / 19 ms |
| Whisper queue wait (incl. 6 s stress requests) | 0 ms | 8.5 s |
| Whisper request (mock 0.3 s / 6 s) | 413 ms | 6.0 s |
| Push → painted on the projection | 26 ms | 34 ms |
| Projection receive → painted | 18 ms | 25 ms |
| Spoken reference → painted (one traced sentence) | 31 ms | — |
| Caption restart gap (1.5 s Chrome start simulated) | 250 ms | 1.75 s |

**Parser cost of the P0 fix:** `parse()` over a mixed set of six sentences, 30 000 calls, Node 22:

| Version | Median | p95 |
|---|---|---|
| `fa7e2ae` | 0.112 ms | 0.283 ms |
| this branch | 0.126 ms | 0.339 ms |

That is about 0.014 ms per sentence, negligible against the ~20 ms detection round trip.

**The new guards add no waiting:**
- the re-hearing check is a comparison;
- the second listen changes only a timestamp.

## 7. What still needs real microphones, captions, Whisper and vMix

None of the following was exercised here:
- real Chrome `SpeechRecognition` (captions are scripted);
- a real Groq or OpenAI Whisper (simulated with controlled delays);
- a USB interface or desk feed;
- the church network;
- vMix (CEF Chrome 86 compatibility is checked statically by `vmixCompat.test.js`);
- the licensed library (57 editions).

| Area | Why the automated tests cannot settle it |
|---|---|
| Chrome caption timing: first result vs audio chunk end | decides whether a second listen counts as the same sentence (§4) |
| Whisper misreadings on the real feed | the disagreement rule depends on real disagreement rates |
| Caption restarts on the church network | how often gap checks run |
| Interim number revisions ("nine" → "nineteen") | real recogniser behaviour |
| vMix overlay with the note layer at 1080p | real CEF renderer and GPU |
| Front-of-house PC 2 stutter on the overlay URL (reported earlier) | display hardware |
| Full catalogue | `scripts/qa-full-catalogue.js` on the owner's Mac |

## 8. Church-hardware acceptance checklist

**Setup:**
- Run on the Di.Verse Mac, with the USB interface and the desk feed, and Chrome current.
- Use a **copy** of the live data folder (`docs/qa/OWNER_RUN_ON_MAC.md`); the installed v1.11.1 stays untouched.
- Record pass or fail for each line, with the stopwatch time where asked.

**Before:**
1. Cold start: Operator page → Start. "Listening…", meter moves (H1).
2. Stop/Start × 10. The microphone dot goes off after each Stop (H2).

**Spoken references (Auto-push on):**

3. Read slowly through the desk:
   - "Turn to John chapter three verse sixteen." → John 3:16;
   - "Romans chapter eight, verse twenty-eight." → Romans 8:28.

   Note the seconds from the end of the sentence to the screen.
4. "Turn with me to Hebrews." then "Chapter twelve verse seven." → Hebrews 12:7.
5. "Romans ate twenty ate" (garbled) → one "[ listened again ]" line, then Romans 8:28 on screen if the second listen hears it clearly; otherwise in the queue (H5).
6. "Isaiah fifty-nine, verse nineteen." with **Whisper double-check on** → Isaiah 59:19 stays on screen. If Whisper reads it differently, the transcript shows "in the queue — the captions showed Isaiah 59:19 for the same words".
7. Then "in the American Standard Version" → Isaiah 59:19 ASV on screen.
8. "Hebrews twelve, seven." → in the queue, **not** auto-pushed (ambiguous form).

**Ordering and safety:**

9. Name John 3:16, then within 3 s Ephesians 2:8. Ephesians stays; nothing older replaces it (H14 with Network Link Conditioner "Very Bad Network").
10. Repeat the Luke 9:56 wording three times → one queue card, never on screen by itself.

**Projection and vMix:**

11. Show a sermon note (title + point) in each layout, then push a verse. The note never covers the reference or the text, on the projector and on the vMix overlay at 1080p.
12. Reload the Operator page with a note on air → the indicator shows it, and Hide removes it.
13. Push 20 verses (H15). No visible delay on the projector or the overlay. Watch PC 2's front-of-house TV for stutter.

**Duration and report:**

14. Listen through a 60–90 min rehearsal (H16). Still listening at the end.
15. Open Setup → Session report:
    - "false alarms / disputed" matches what the operator saw;
    - every verse that went up on its own shows its path (captions / check / gap / focus) in the export;
    - no sermon wording unless the privacy option was turned on.
16. Export the report and keep it. Any disputed line names the path to look at.

**Release gate:** items 3–10 pass, with no wrong verse on screen by itself. Items 11–13 pass on the vMix PC. Item 15's numbers agree with the operator's notes.
