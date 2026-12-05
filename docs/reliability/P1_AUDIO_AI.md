# P1: audio and AI reliability

Branch `claude/critical-reliability-v1.12.1`.

## AI detection: `Groq detection failed: Request timed out.`

**Where it happens.** `services/claude.js`, called from the AI layer of `routes/detect.js`. That layer runs only for the Operator's rolling AI window, and only when the parser, quotes and the verse finder found nothing.

| Before | Now |
|---|---|
| Groq requests: 15 s SDK timeout, plus one more 15 s request after a 400 (up to 30 s) | 12 s per request, no SDK retries |
| Claude requests: **no timeout set** (SDK default 10 minutes, 2 retries); falling back to Groq after a connection error added up to 15 s more | 12 s per request, no SDK retries |
| Groq model list on first use: no timeout | 12 s, no retries |
| No limit on the whole AI layer | **15 s deadline** for the layer. Past it the request answers `type: 'none'` with an error saying it timed out and that nothing was shown from it. A late provider answer is discarded. |
| No AI timings | `server.ai.detect` duration, with timeout and error counts, at `GET /api/latency` |

**Fail-closed behaviour.** Checked in `test/ai-failclosed.test.js` against a local fake provider, with no key and no network. 6 of 6 pass. Against the previous code, the first test hangs.

- A provider that never answers ends the request at the deadline. Nothing is shown, and no weak local hint is promoted to a result.
- A named reference never waits for the AI: the parser answers first (under 1 s while the provider hangs).
- An AI answer is checked against the local Bible, shows the local text, and is never auto-push eligible (`intent: 'inferred'`).
- An answer below confidence 0.7 shows nothing.
- An AI reference that does not exist is never shown as a verse.

## Audio

The audio reliability branch `claude/audio-operator-reliability-v1.12.1` (`0e09a51`) is already contained in the base (`691d653`). Its safeguards are present and unchanged:

- bounded Whisper requests: 20 s, no retries server-side, plus a client-side abort;
- caption fragment handling and caption restart-gap recovery;
- session resets: results from a stopped session are dropped;
- redundant double-check backlog handling;
- serial chunk order;
- the separation between primary transcription, gap recovery and re-checks.

`mic-lifecycle` (60 checks) passes in the browser gate.

**Added:** `server.whisper.request` duration and timeout/error counts at `GET /api/latency`, matching the existing browser-side `whisper.queueWait`, `whisper.request` and `whisper.heardToText`.

## Privacy observation (pre-existing, not changed)

The spec asks that logs carry durations, phases, IDs and outcome categories only. Three pre-existing server **console** lines print speech content to the terminal:

- `[Whisper:…]` prints the first 100 characters of each transcription;
- `[Groq Detection] no JSON in reply` prints part of a model reply;
- `[PUSH]` and `[Parser]` print references.

Nothing is persisted by Di.Verse. If the packaged app captures stdout to a log file, these lines would persist transcripts. I have not changed them, because that would change existing operational output. **This is your decision.**

## Not run (needs the workstation)

These are the spec's physical tests: the Mac microphone, the captions, the Whisper rehearsal, and a real provider timeout. In a rehearsal, `DiVerseLatencyReport()` in the Operator console and `GET /api/latency` give the live caption, Whisper and AI paths, each with count, median, p95, max and failure/timeout counts.
