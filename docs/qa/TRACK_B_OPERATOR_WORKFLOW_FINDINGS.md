# Track B: operator workflow and hardware validation, findings (v1.12.0 RC1)

- **Branch:** `claude/hardware-validation-v1.12.0`, based on `feature/latency-diagnostics-v1.12.0` (Track A).
- **Scope:** the microphone lifecycle, Chrome captions, the Whisper fallback and second listen, device and permission handling, and projection responsiveness while listening.
- **Evidence:**
  - `docs/qa/evidence/mic-lifecycle-before-fixes.json`: Track A's operator page, final harness, 60 s soak.
  - `docs/qa/evidence/mic-lifecycle-after-fixes.json`: this branch, 120 s soak.
- **Method:** both runs come from `test/browser/mic-lifecycle.js`.
  - Real Chromium with a fake audio device fed a synthetic, speech-shaped signal. `getUserMedia`, AudioContext, the PCM worklet and its chunking are real.
  - The captions come from a scripted stand-in, and `/api/transcribe` is answered locally with a controlled delay.
  - Durations and outcome codes only.
- **Not done:** no real Mac or USB-interface hardware was available to this work. The hardware procedure is `docs/qa/HARDWARE_VALIDATION_MAC_USB_AUDIO.md`, and its steps H1 to H18 are still to be run.

## Results

| Check | Before fixes | After fixes | Timing (after) |
|---|---|---|---|
| Cold start | PASS | PASS | Start click to listening: 41.5 ms |
| 12 × Stop/Start, no leaks | PASS | PASS | Start median 20.2 ms, p95 31.2 ms |
| First worklet heartbeat (Track A phase) | | | Median 99 to 103 ms, p95 135 to 175 ms |
| Double click on Start opens one stream | **FAIL**: 2 streams, 2 AudioContexts; 1 of each still open after Stop | PASS | |
| Stop during a pending automatic restart | **FAIL**: listening came back after Stop | PASS | |
| Permission denied message | PASS | PASS | Now names the Chrome and macOS settings |
| Input in use by another app | **FAIL**: "Mic error: Could not start audio source" | PASS | |
| No input found | PASS (raw text) | PASS (guidance) | |
| USB input unplugged mid-service | **FAIL**: restarted on the laptop microphone, choice forgotten | PASS: waits, says so | |
| USB input plugged back in | **FAIL**: never resumed | PASS | Resumed 117 ms after the device came back |
| Captions healthy: Whisper on standby | PASS | PASS | 0 Whisper requests |
| Second listen: the unclear sentence sent exactly once | PASS | PASS | |
| Second listen never crosses sessions | PASS | PASS | |
| Deaf captions rebuilt | PASS | PASS | 1 rebuild within 9 s |
| Captions end, then restart | PASS | PASS | 269 ms |
| Captions blocked: Whisper primary, reference queued | PASS | PASS | |
| Caption path not blocked by queued Whisper work | PASS | PASS | Caption final to queue: 61 ms, with 4 to 5 sentences waiting for Whisper |
| Whisper requests after Stop | **FAIL**: 2 more sent | PASS: 0 | |
| Slow Whisper (6 s per request, a sentence every ~3.2 s) | INFO | INFO | Wait before send: median 5.6 s, p95 11.3 s (before: median 10.3 s, p95 17.3 s) |
| Projection while listening (20 pushes) | PASS | PASS | Push to projection render: median 8 ms, p95 11 ms |
| Prolonged listening | PASS (60 s) | PASS (120 s) | Max heartbeat gap 110 ms, 0 watchdog restarts, heap +5 KB |
| Stalled audio: watchdog recovers | PASS | PASS | 31.8 s (30 s threshold + restart) |
| Final cleanup | **FAIL**: 1 AudioContext leaked by the double start | PASS | |
| Page errors | PASS | PASS | |

**Totals:** before, 21 passed and 9 failed; after, 30 passed and 0 failed. The after-fix result held in 3 further runs.

**Regression:**
- `npm test`: 221 tests, 218 passed, 0 failed, 3 skipped (the full-catalogue, spoken-catalogue and modern-wording checks, which need the full library or BSB/WEB in the test copy).
- Browser tests:
  - `listening`: passed 3 times out of 3.
  - `screen-guard`: passed.
  - `regression`: 17 checks.
  - `translations`: 41 checks.
  - `setup-database`: 20 checks.
  - `sermon-virtualset`: 25 checks.

## Weaknesses found and fixed

These are in `public/operator/index.html` on this branch. None of Track A's timing lines or its parallelised startup were touched; Track A's own timing report is read, not duplicated.

1. **Start pressed twice.** A double click on Start, a click while Chrome's permission prompt was showing, or a watchdog restart racing a click, ran `startListening` twice. The first stream and AudioContext were never closed: the microphone stayed in use and the AudioContext was leaked.
   - Fix: `guardedStart()` allows one start at a time, and the button reads "Starting…" while it's in progress.
2. **The operator's Stop lost to a pending restart.** The watchdog or track-loss restart waits 500 ms. Stop in that window was overridden.
   - Fix: the pending restart is visible ("Restarting…", button "Stop"), and the button cancels it.
3. **An unplugged USB interface was silently replaced by the laptop microphone.**
   - Cause: the device list cleared the saved choice on `devicechange`, and the automatic restart then opened the system default.
   - Effect: listening carried on from the laptop's own microphone, with the captions/Whisper logic switched to the default-device mode, and the choice was forgotten.
   - Fix: the saved input stays chosen and is shown as "(not connected)". Listening waits ("Audio input not connected") and resumes on its own when the device returns, via `devicechange` plus a 2 s poll.
   - On System default, an automatic restart that lands on a different input now says so.
4. **Error messages without guidance.**
   - Fix: denied, in use, not found and disconnected each give the action to take, including the macOS privacy setting.
   - A failed start now also releases a half-opened stream or AudioContext.
5. **Whisper requests after Stop.**
   - Effect: sentences already queued were still sent, costing transcription quota. Because the chain is serial, they also delayed the first sentence of the next session: 5.9 s in the before-run, 10 ms after the fix.
   - Fix: a stopped session's queued requests are skipped.
6. **Leftovers across sessions.** Stop now clears the last sentence kept for a second listen and resets the watchdog clock.

## Open items (not changed; need coordination or an owner decision)

- **O1, stale startup sessions: resolved on `claude/startup-session-guard-v1.12.0`.**
  - Each startup attempt now owns its stream and AudioContext until one commit point after its last await, and checks its session after every await.
  - A stale attempt releases only what it acquired, shows no alert and leaves the newer session and the UI alone. Stop can be pressed while a start is in progress.
  - Deferred-promise race tests (R1 to R4b in `test/browser/mic-lifecycle.js`) fail 6 out of 6 on the previous code and pass 6 out of 6 with the fix. Evidence: `docs/qa/evidence/startup-races-before-fix.json` and `docs/qa/evidence/startup-races-after-fix.json`.
- **O2, a chosen interface turns the live captions off.** Chrome's speech recognition always listens to the Mac's default input, so with the interface chosen in Di.Verse's list every reference waits for Whisper: seconds, and it needs internet and a key.
  - Recommended routing in the hardware procedure: make the interface the Mac's default input and leave Di.Verse on System default. Captions and Whisper then both hear it.
  - A short hint in the input list would make this discoverable.
- **O3, automatic gain follows "chosen or default", not the kind of input.** With the recommended routing, Chrome's auto gain is on for a line-level desk feed.
  - Check for level pumping in hardware step H4.
  - If it pumps, a "line input: no auto gain" option is needed. That's an owner decision, and the change sits in `startListening`'s constraints.
- **O4, slow Whisper falls behind.** At 6 s per request and a sentence every ~3.2 s, sentences waited up to 11.3 s before being sent (p95, after fixes). Late sentences are still transcribed.
  - The holdback guard (screen-guard test) stops them replacing a newer screen.
  - The caption path is unaffected (61 ms).
  - Bounding the queue, or allowing two requests with ordered display, is a latency decision for Track A. Not changed here.
- **O5, the watchdog only detects a stalled audio graph, after 30 s.** A muted desk send or a pulled cable on the interface input keeps delivering silence, so it looks like a quiet room. The operator has to watch the meter (hardware step H18).
  - A "no signal for N minutes while listening" notice would help, but needs an owner decision on N.
- **O6, the second listen is correct.** In both runs the unclear sentence was sent once for repeated signals. The following 8 s of sentences also go to Whisper by design ("listening harder"). Its detection uses the existing duplicate and holdback guards; nothing was changed there.
- **O7, offline.** Chrome's live captions use Google's service, so without internet neither captions nor Whisper work and the page shows "OFFLINE — manual only". Manual search and projection keep working (hardware step H14).

## Boundaries kept

- **Not changed:**
  - Bible databases, translation libraries and licensed-translation guards;
  - the Auto-push confidence threshold, duplicate prevention, the holdback guards, scripture validation and queue-first behaviour;
  - Track A's instrumentation and startup ordering;
  - `main`, PR #21, the live v1.11.1 installation, installers and releases.
- **Logs:** nothing new is sent to the server or written to the console. On-page messages show device labels only on the operator's own screen.
