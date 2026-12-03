# v1.12.1: audio pipeline and operator reliability

**Branch:** `claude/audio-operator-reliability-v1.12.1`, based on `release/v1.12.0-rc2` (`df756d8`).

**Scope:** the browser audio orchestration and transcription pipeline:
- `public/operator/index.html`
- `public/worklets/pcm-processor.js`
- their tests.

`routes/detect.js`, `services/parser.js` and `services/navigation.js` are **not** changed. What they would need is in "Handoff" below.

Every defect below was reproduced by a test that fails on rc2 and passes on this branch. Evidence: `docs/qa/evidence/audio-v1.12.1/`.

## Root causes and corrections

### 1. Caption fragments were read as complete instructions

**Cause:**
- Chrome finalises a caption at any short pause, including mid-sentence. "…and the next — generation will rise" arrives as two finals: `and the next` and `generation will rise up`.
- Each final was a separate sentence and a separate detection.
- The anchored spoken-cue patterns accept `and the next` as a complete "next verse" command, so a pause in a sentence moved the screen.
- The same mechanism produces the many 1–3-word "sentences" in session reports, such as the 87 sentences recorded on 2 December.

**Fix** (`captionFinal`, `releaseHeldCaption`):
- A final of 5 words or fewer is held for up to 700 ms. If more speech follows, it is joined to the rest of its sentence and sent as one sentence, under the same sentence number. If nothing follows, it is processed as it was.
- While held, it is checked at once as words still being spoken (`interim: true`). The server already defers ambiguous short cues ("next", "go to 17", "read that again") for interim text. So:
  - unambiguous cues and references act immediately;
  - ambiguous ones act only when the sentence turns out to be complete.
- Only a bare ambiguous command on its own gains up to 0.7 s.
- The existing same-sentence de-duplication (`cuesDone`, `handledInUtt`) still prevents double actions.

**Tests** (`test/browser/mic-lifecycle.js`), each using a scripted caption stand-in:
- `caption-fragment-is-not-a-command` and `caption-fragment-joins-its-sentence` fail on rc2.
- `bare-next-on-its-own-still-steps-once`, `short-unambiguous-command-steps-once` and `split-reference-found-once` protect existing behaviour.

### 2. Speech was lost while captions restarted

**Cause:**
- A sentence counted as "covered by captions", and so was not sent to Whisper, if *any* caption result arrived after it began.
- When Chrome ends recognition (`onend`, which happens routinely) or Di.Verse rebuilds it, there is a gap of 0.25 s plus Chrome's start-up time.
- The words in that gap belonged to a sentence that already had a caption result, so neither engine transcribed them.

**Fix:**
- The times captions were not listening are tracked (`captionsDown` / `captionsUp`, via `onend`, `onstart`, rebuilds and `stopCaptions`).
- A covered sentence that overlaps such a gap is sent to Whisper as a gap check:
  - its words are shown ("captions restarting — Whisper heard: …");
  - its references go through the normal queue, duplicate and holdback rules;
  - no spoken cue is acted on from it, because the captions may already have acted on part of it.

**Test:** `caption-restart-gap-reaches-whisper`. It fails on rc2 (0 Whisper requests, the reference never found).

### 3. Captions from a stopped session counted for the next one

**Cause:** `captionsLastResult` survived Stop/Start. The first sentence of a new session could count as "covered" by captions written before Stop, so neither engine heard it.

**Fix:** reset when listening starts, together with the gap record.

**Test:** `previous-session-captions-not-counted`. It fails on rc2.

### 4. A refusal of live captions lasted until the page was reloaded

**Cause:** `captionsBlocked` was never reset. After the operator allowed captions and pressed Stop/Start, Di.Verse stayed on Whisper only, and caption rebuilds were disabled.

**Fix:** captions are tried again each time listening starts. A real refusal blocks them again within milliseconds, as before.

**Test:** `captions-retried-after-restart`. It fails on rc2.

### 5. A hung transcription request stopped all transcription

**Cause:**
- Whisper requests run strictly one after another, to keep spoken order.
- The browser request had no time limit. If the server or network stopped answering (for example while the supervisor restarted Di.Verse), every later sentence waited behind it for the rest of the service.

**Fix:**
- Each request is cancelled after `WHISPER_REQUEST_TIMEOUT_MS` (45 s). That's above the server's own limit of 20 s for each of two providers.
- The operator sees "Transcription took longer than 45 s: that sentence was skipped". Order is kept.

**Test:** `whisper-survives-a-hung-request`. It fails on rc2: one request, then nothing.

### 6. Stale double-check work delayed transcription

**Cause:**
- With Whisper double-check on, every sentence also goes to Whisper even though the captions already wrote it.
- When transcription is slower than speech, these redundant requests pile up in the serial queue, ahead of anything newer.
- Measured on rc2 at 6 s per request: median 7.0 s and maximum 14.1 s waiting before such a request was even sent.

**Fix:** `whisperEnqueue` skips, when its turn comes, a request that is:
- only redundant (double-check or listening harder);
- and older than 10 s.

Sentences Whisper alone heard (captions missed them) and caption-gap checks are **never** skipped. The queue stays strictly serial: nothing runs concurrently, nothing is reordered.

**Test:** `double-check-backlog-bounded`, which identifies each sentence by its audio. It fails on rc2 (maximum 14.1 s). With the fix the maximum stayed under 10.5 s (median 6.7 s, maximum 8.5 s in the development run).

### 7. Translation requests followed the screen instead of the reference just named

**Cause:**
- A spoken edition request ("…in the Good News") always re-fetched the verse on screen (`currentVerse`).
- With queue-first, the default since v1.11.1, "Isaiah 59:19 in TPT" waits in the queue while Isaiah 59:9 is still on screen. The following "Good News" then produced Isaiah 59:9 GNT.

**Fix** (`pendingSpoken`, `pendingSpokenTarget`, `switchPendingTranslation`):
- The reference the preacher last named (parser or attention source) that went to the queue is remembered, with a screen-change counter.
- While the screen hasn't changed since and that card is still queued, an edition request applies to it:
  - it is fetched in the new edition (real text only);
  - its queue card is replaced and selected;
  - the screen is left as it is, and it is never pushed automatically.
- If the edition can't give that passage, nothing changes: no stand-in, and the on-screen verse is not switched instead.
- Once the reference is on screen, edition requests re-show it as before.

**Test** (`test/browser/translations.js`), with YLT standing in for TPT, ASV for GNT, and NKJV for an edition that isn't installed. It fails on rc2 at the ASV step ("Translation: ASV — Isaiah 59:9").

### 8. Chunk boundaries cut words and dropped soft onsets

**Cause** (`pcm-processor.js`):
- When a chunk reached its maximum length (8 s; 20 s with Groq) while speech continued, it was cut exactly there, mid-word, and both halves went to Whisper separately.
- When silence was discarded after 2.5 s without speech, a soft start of a word already in the buffer was discarded too.

**Fix:**
- A forced cut is made at the quietest block of the last 1.2 s (a breath), and the rest is carried into the next chunk: nothing lost.
- Discarded silence keeps a 0.3 s pre-roll.
- Natural-pause cutting (0.65 s) and every threshold are unchanged.

**Tests** (`test/worklet.test.js`): the forced-cut test and the soft-onset test both fail on rc2 (cut at exactly 8.000 s; 0.148 of 0.2 s onset kept).

## Not changed, and why

- **Chrome's own restarts (`onend`):** Chrome decides when to end recognition, after silence, about a minute of speech, or a network blip. Di.Verse restarts it after 250 ms, as before. What changed is that the gap no longer loses speech (item 2), and restarts are now counted (`captionEnds`).
- **Deaf-caption rebuilds:** the existing rebuild rule (no caption for 5 s while 3 s of speech is heard) is unchanged. The December 2 report's six restarts are these rebuilds. The report's own advice already points at the internet connection, because Chrome's captions depend on Google's service.
- **Concurrency:** none added. A second Whisper request in parallel would reorder the transcript, the context sent with detection, and the server's joining of "Romans … chapter 8" across sentences.

## Measured stages

Measured in Chromium with a fake device, synthetic speech and controlled Whisper delays (the `mic-lifecycle` suite). These are pipeline measurements, not church hardware. The timings are kept in memory only (`DiVerseLatencyReport()`), with no wording and no audio. The counters are in `DiVerseAudioReport()`.

| Stage | How measured | Result (median / p95) |
|---|---|---|
| End of speech → audio chunk | Natural-pause cut, by design | 0.65 s of silence + at most one 128-sample block |
| Microphone start → first audio | `mic.firstAudioHeartbeat` (Track A) | 99 ms / 120 ms |
| Chunk → Whisper request sent (queue wait) | `whisper.queueWait`, all scenarios incl. 6 s requests | 0 ms / 8.4 s |
| Whisper request (round trip) | `whisper.request`, the mock answers in 0.3 s or 6 s | 315 ms / 6.0 s |
| End of speech → Whisper text | `whisper.heardToText` | 318 ms / 14.4 s (the 14 s case is captions blocked with 6 s requests, the deliberate stress case) |
| Double-check requests, wait before send (6 s requests) | `double-check-backlog-bounded` | 6.7 s / 8.4 s (rc2: 7.0 s / 14.1 s) |
| Primary Whisper sentences, wait before send (captions blocked, 6 s requests) | `slow-transcription-backlog` | 5.6 s / 11.3 s, unchanged by design: never skipped, never reordered |
| Caption final → queue, with a Whisper backlog | `caption-path-not-blocked-by-whisper` | 55 ms |
| Caption restart gap | `caption.restartGap` | 250 ms / 1.75 s (1.5 s Chrome start-up simulated) |
| Detection round trip | `detect.captions` / `detect.interim` / `detect.whisper` | 15 / 8 / 13.5 ms median (local server) |
| Translation switch, request to done | `translation.switch`, translations suite | 11 ms / 1.5 s (the slow case is a deliberately delayed ASV lookup) |

Counters from the same run (`DiVerseAudioReport()`):
- 6 Chrome caption ends and 4 rebuilds;
- 7 captioned sentences sent to Whisper because captions were restarting;
- 5 fragments held, 4 joined to their sentence;
- 34 Whisper requests sent, 3 stale double-checks skipped, 1 timeout.

Evidence: `docs/qa/evidence/audio-v1.12.1/mic-lifecycle-after.json` and `docs/qa/evidence/audio-v1.12.1/translations-after.log`.

## Handoff (contracts and backend requests)

- **No API change.** `/api/detect`, `/api/transcribe` and `/api/verse` are called exactly as before. Held caption fragments use the existing `interim: true` request, so the client now **relies on** the server deferring ambiguous short cues for interim text (`deferInterim` in `services/navigation.js`, honoured in `routes/detect.js`). Please keep that behaviour, or tell this side if it changes.
- **Request for the detection owner (not done here):** `/api/detect` doesn't receive when words were heard. The server's joining of a book named in one sentence with numbers in the next (`attention`) is by arrival order. A late Whisper result can therefore arrive after newer caption sentences and be joined with them. Suggestion: accept the existing client `heardAt` in the detect body and ignore or expire attention state by heard time. The client can send it without other changes.
- **Request for the diagnostics owner (optional):** the per-minute `audio` record only stores `rebuilds`. Useful additions, all already counted in the page (`DiVerseAudioReport()`):
  - `captionEnds`
  - `captionGapChunks`
  - `fragmentsJoined`
  - `whisperStaleSkipped`
  - `whisperTimeouts`
- **Behaviour the operator may notice:**
  - a bare "Next." acts up to 0.7 s later;
  - words the captions missed while restarting appear as "captions restarting — Whisper heard: …";
  - an edition request while a just-named reference waits in the queue changes that queue card, not the screen.

## Remaining limitations

- **Fragment window:** a mid-sentence fragment longer than 5 words that happens to match a spoken-cue pattern is still processed on its own. The anchored patterns make this unlikely.
- **Skipped double-checks:** skipped redundant requests mean Whisper's second opinion is lost for those sentences. The captions' own result stands.
- **Real hardware:** not exercised here. The church procedure is in `docs/qa/HARDWARE_VALIDATION_MAC_USB_AUDIO.md`. Run H4, H7, H14 and H16 on this branch before release.
