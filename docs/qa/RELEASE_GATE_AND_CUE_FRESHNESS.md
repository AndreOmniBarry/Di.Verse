# v1.12.0: browser release gate and spoken-cue freshness

## Browser regression gate

**Command:** `npm run test:browser`, which runs `scripts/run-browser-tests.js`. It runs all seven suites in `test/browser/`, one after another:
- `listening`
- `mic-lifecycle`
- `regression`
- `screen-guard`
- `sermon-virtualset`
- `setup-database`
- `translations`

**Why one at a time:** `listening` and `screen-guard` use fixed ports, and every suite starts its own Di.Verse server on a throwaway copy of `db/bible.db`. The repository copy is only read.

**Evidence:** written to `qa-output/browser/`:
- `<suite>.log` for each suite;
- screenshots and results JSON for `regression`, `sermon-virtualset` and `mic-lifecycle`;
- `summary.json`, with each suite's exit code and duration.

**Run one suite:** `npm run test:browser -- screen-guard`.

**Playwright:** pinned in `devDependencies` at exactly `1.63.0`. CI installs Chromium with `npx playwright install --with-deps chromium`.

**CI** (`.github/workflows/stable-release.yml`):
- A `browser-tests` job seeds the four public-domain starter editions (`npm run seed`: KJV, ASV, YLT, BBE) and runs the gate.
- It uploads `qa-output/browser/` as an artifact whether the run passes or fails.
- `packages`, the installer build, needs both `tests` and `browser-tests`. `publish` needs all three.

**Scope:** CI proves the application's behaviour on the starter editions. It does **not** stand in for the owner's library. The full 57-edition check is still `scripts/qa-full-catalogue.js`, run on the owner's Mac against a copy (`docs/qa/OWNER_RUN_ON_MAC.md`). The spoken-catalogue tests keep skipping in CI for the same reason.

## Spoken navigation cues: freshness window

**Rule:** a spoken navigation cue is acted on only if it was heard at most **12 s** ago (`CUE_MAX_AGE_MS` in `public/operator/index.html`). The cues covered are next or previous verse or chapter, a direct verse, repeat, and reading on.

**An older cue:**
- is not pushed;
- does not enter the queue;
- does not change the translation or the reading lock.

The transcript shows `"next verse" ignored — heard N s ago`.

**Checked earlier and unchanged:**
- the same-sentence de-duplication (`cuesDone`);
- the screen-change guard (`heardAt < lastScreenChange`);
- queue-first mode;
- translation handling;
- confidence rules.

**What "age" measures:**
- `heardAt` is set by the Operator page.
- Live captions: the moment the detection request is sent, about 0.1 s after the words. Measured: caption final to queue, 56 to 61 ms (`docs/qa/evidence/mic-lifecycle-after-fixes.json`).
- Whisper (Mac microphone): the end of that sentence's audio. Age = wait in the serial Whisper queue + transcription + detection.
- Windows audio bridge: stamped by the server when the transcript arrives, so its age covers detection only.

**Why 12 s:**

| Evidence | Value |
|---|---|
| Captions cue path | under 0.1 s |
| Normal Whisper (no backlog): one request + detect | a few seconds; Groq chunks are 6 to 20 s of audio, sent after the sentence ends |
| The page's own captions/Whisper "same words" window (`addToQueue`) | 8 s |
| Second-listen window / reading lock | 6 s / 12 s |
| Provider timeout before failover (`routes/transcribe.js`) | 20 s per provider |
| Track B stress run (6 s per request, a sentence every ~3.2 s) | median 5.6 s and p95 11.3 s waiting in the queue, plus the 6 s request (`docs/qa/evidence/mic-lifecycle-after-fixes.json`) |

12 s sits above the 8 s window the page already treats as "the same moment" for captions and Whisper, plus room for a slow transcription. Normal Whisper cues are kept.

What gets refused is what only a backlog or a provider timeout produces. At that age the preacher has usually moved on, and a step would move a screen they've already left. The 20 s timeout alone would otherwise allow cues 20 to 40 s old.

The hardware procedure's slow-network step (H14 in `docs/qa/HARDWARE_VALIDATION_MAC_USB_AUDIO.md`) should confirm real Whisper ages on the church network. If normal ages there approach 12 s, raise the constant rather than disable the rule.

**Tests:** in `test/browser/screen-guard.js`, section "Spoken navigation cues: freshness". Each case uses the real `/api/detect` answer with an exact `heardAt`:
- a fresh cue;
- the same cue twice in one sentence;
- a cue just inside the window (11 s);
- expired next, previous, direct-verse and repeat cues with the screen unchanged;
- an expired cue after a screen change;
- a fresh cue in queue-first mode (queued once);
- an expired cue in queue-first mode (not queued).

**Evidence:** `docs/qa/evidence/cue-freshness-before-fix.log` shows 5 failures. `docs/qa/evidence/cue-freshness-after-fix.log` shows all passing.
