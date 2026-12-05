# Di.Verse Critical Reliability Programme

**Status:** Engineering specification and acceptance direction. This document is not an implementation, merge approval, release approval, or deployment instruction.

**Engineering base:** `integration/v1.12.1-rc` at `691d653f20135dcce80efb64af13d3f93f00b4af`.

**Owner's live environment:** Di.Verse v1.12.0 on macOS, with a local Bible database reported as approximately 335 MB and 57 local editions. The live installation and its Bible database are protected and must not be modified as part of this programme.

**Primary rule:** Di.Verse must prefer showing nothing to showing the wrong scripture. Accuracy is the gate; speed must be improved without weakening accuracy.

## 1. Observed live-service failures

The owner reproduced the following during a real operator session. These are user-observed symptoms, not all independently root-caused yet.

1. **False and unrelated references:** while the preacher was discussing and correcting references, unrelated verses entered the queue. In the example, Revelation 1:6 was the intended passage, but three or four unrelated references appeared before the final correction was spoken.
2. **Translation switching:** changing Bible editions sometimes took more than six seconds.
3. **Projection delay:** after pressing Push to Screen in one Chrome tab, the other Chrome tab took approximately 14 seconds to show the verse. This needs stage-by-stage measurement; do not assume that it is a WebSocket problem or a Chrome-only issue.
4. **Manual lookup delay:** typing `exo 14:14` and pressing Enter produced no immediate visible response. The owner then clicked Show several times; the result appeared roughly seven seconds later, while the owner was also changing translation.
5. **AI provider timeout:** the transcription feed displayed `Groq detection failed: Request timed out.`
6. **Positive progress to preserve:** the owner reported that spoken passages were being displayed more accurately and faster than earlier versions. Do not regress that progress.

Immediate safety for the live v1.12.0 installation: Auto-push should remain OFF while false-positive reference arbitration is unresolved. Every candidate must be reviewed and its verse text checked before it is pushed.

## 2. Engineering baseline and related work

Use `integration/v1.12.1-rc` as the integration base. Do not use `main`, the installed v1.12.0 checkout, or an older release candidate as the new programme's base without explaining why.

Related branches are inputs for review, not branches to merge wholesale:

- `integration/v1.12.1-audio-reference` (`a840651073f2541dac618a3d803e194b5dc3460a`): common base of the independent QA work and earlier audio/reference integration.
- `claude/audio-operator-reliability-v1.12.1` (`0e09a51f583c77e84cd79d3c48c8e9e5ce0ed776`): caption fragment handling, caption restart gaps, session resets, bounded Whisper request timeouts, redundant double-check backlog handling, translation target retention, and PCM chunk boundary work. Its report records some remaining slow primary Whisper queue scenarios; review tests and actual acceptance rather than relying on the summary.
- `claude/projection-quality-v1.12.1` (`fa7e2ae5857caae27a0e4be6b9da4e86393f18d9`): projection note layout/persistence fixes and end-to-end render tracing. Its documented synthetic-browser measurement of push-to-painted was median 23 ms, p95 42 ms over 20 pushes; this is not a physical LAN/PC 2 rehearsal.
- `chatgpt/reference-arbitration-v1.12.1` (`0bac069b2e8cde1ae8d56206c2aa467472369ea0`): divergent parser/attention and stale-result changes. Compare each commit and test against `integration/v1.12.1-rc`; cherry-pick only demonstrably missing behaviour. Do not merge the branch wholesale.
- `assistant/reliability-db-benchmark-v1.12.1` (`bcaef61640fccbc80d6b4f946c9967b89d4f5c2b`): read-only SQLite lookup benchmark, test and synthetic-scale evidence. Review and use selectively.
- `assistant/scripture-conformance-v1.12.1` (`55ce19754a160f4d1584ebeadcad34f5c5c70f99`): test-first punctuation and scripture correction cases. Review and integrate the test file selectively; it does not implement production fixes.

All branches above are inputs only. Preserve Claude's existing Lushly and runtime compatibility commits. Do not merge the assistant branches, modify `main`, or deploy without explicit owner approval.

## 3. Priority order

### P0 — Scripture reference accuracy and correction arbitration

Inspect `services/parser.js`, `routes/detect.js`, `services/attention.js`, the verse finder and Operator `handleDetection()`.

Known parser defect from the v1.12.1 integration audit: `normaliseNumbers()` splits only on whitespace. Punctuation attached to spoken number words and hyphenated number words can change the parsed reference. The audit recorded these incorrect results:

| Whisper-style text | Incorrect result | Required result |
|---|---|---|
| `Turn to John chapter three verse sixteen.` | John 3:1 | John 3:16 |
| `Romans chapter eight verse twenty eight.` | Romans 8:20 | Romans 8:28 |
| `Romans chapter eight, verse twenty-eight.` | Romans 8:1 | Romans 8:28 |

Fix punctuation and hyphenated cardinal-number handling without corrupting separators, ranges, numbered Bible books, ordinals, ordinary sermon language or chapter-only references. Add deterministic parser tests and route-level tests.

Reference arbitration must distinguish:

- a positively cited reference;
- a reference mentioned as an example or as historical context;
- a quoted or paraphrased passage;
- a rejected reference;
- a correction or replacement of an earlier reference;
- multiple references intentionally cited in one utterance.

Acceptance scenarios:

1. `That is not correct. Malachi 3:8 is not the passage. Hebrews 7:3 is also wrong. The correct passage is Revelation 1:6.` Expected final actionable result: Revelation 1:6 only. Rejected references must be retracted from actionable queue candidates.
2. `Not John 3:16; I mean John 3:17.` Expected: John 3:17 only.
3. `It is not Revelation 1:6.` Expected: no actionable scripture result.
4. `John 3:16 is not the passage; today we are using Romans 8:28 instead.` Expected: Romans 8:28 only.
5. `Romans 8:28 and Philippians 4:13.` Both may be legitimate references; retain both as candidates in spoken order, but apply the configured operator approval policy.
6. Correction delivered across two Chrome caption fragments, or caption followed by a later Whisper correction.
7. A delayed Whisper result from earlier speech arriving after a current caption correction must not replace or reintroduce rejected scripture.

Do not implement a crude rule that removes every reference near the word `not`. Negation scope, contrast, quotation and replacement must be distinguished. When intent cannot be resolved confidently, return a queue-only suggestion or no result.

**Finder/AI safeguards:** the integration route can promote a strong local word-finder result to an explicit result at 0.90 confidence. Confidence alone is not proof of the preacher's intent. Implicit finder/quote/AI candidates must not auto-push. A positive exact parser result still requires punctuation correctness, canonical reference validation, freshness, duplicate control and rejection/correction arbitration.

**Auto-push policy:** keep it disabled by default during the repair and rehearsal phase. Do not restore automatic projection until the P0 acceptance corpus passes. If later enabled, only a fresh, final, unambiguous, validated explicit reference may qualify. Implicit suggestions and rolling AI windows remain queue-only.

### P1 — Manual lookup responsiveness and duplicate prevention

Inspect `quickGo()`, `phraseSearch()`, `manualSearch()`, their keyboard/button handlers and the `/api/verse` route.

Existing code already has an Enter-key path through `quickGo()`. Do not blindly add a second listener. Reproduce the issue in a real browser and verify that Enter and Show call the same single submission routine.

Required behaviour:

- One Enter press or click creates exactly one lookup.
- A request-in-flight guard disables Show and exposes an immediate pending state.
- Repeated clicks/Enter presses cannot create duplicate requests.
- A newer submission supersedes or safely cancels an obsolete submission.
- The input is not erased until a valid result has been received and accepted.
- Invalid input, missing verse, unavailable edition, timeout and network failure each produce immediate, visible feedback.
- Test `exo 14:14`, `Exodus 14:14`, `EXO 14:14`, ranges and the supported abbreviated references.

Measure click/Enter → handler → HTTP start → route completion → result rendered → push → projection painted. Do not attribute a seven-second end-to-end delay to SQLite until each stage has been timed.

### P1 — Local translation switching and Bible database lookup

Inspect `services/bibleDb.js`, its lookup predicates, translation provider paths, and the Operator translation-switch sequence.

Required behaviour:

- Distinguish local SQLite lookup from online/provider retrieval and from projection rendering.
- Keep the current visible passage stable during an edition change.
- Show an immediate busy state and a visible completion/failure state.
- Newest request wins; older delayed responses cannot overwrite newer choices.
- Never label KJV or other fallback text as the requested edition.
- Never claim a licensed translation is available unless the exact requested text is actually present and permitted for the relevant use.
- Preserve passage ranges when switching editions.

Benchmark the actual owner Bible database read-only before changing production SQL. Compare the current query and a candidate using `book_num` plus exact canonical `book`, and inspect the actual indexes, alias labels, query plan, result equivalence and warm/cold timings. Do not add or rebuild an index during the benchmark. Do not update the production query unless the real database demonstrates equivalent rows and a measurable benefit.

Independent benchmark artefacts:

- Script: `scripts/qa/reliability-db-benchmark.js` on branch `assistant/reliability-db-benchmark-v1.12.1`.
- Test: `test/reliability-db-benchmark.test.js` on the same branch.
- Instructions: `docs/qa/RELIABILITY_DB_BENCHMARK.md`.
- Synthetic-only evidence: `docs/qa/evidence/RELIABILITY_DB_BENCHMARK_SYNTHETIC_57.md`.

That synthetic run measured 2,100,963 rows and 57 synthetic editions: current lookup median 1.859 ms/p95 2.449 ms; candidate median 0.014 ms/p95 0.033 ms; zero mismatches across 912 reference/edition pairs; database hash unchanged. This is synthetic evidence only. It must not be represented as the owner's database or expected product speedup.

### P1 — Projection responsiveness and multi-PC validation

Use the render trace approach from `claude/projection-quality-v1.12.1` if it integrates cleanly. Measure with monotonic clocks and per-screen receive-to-paint acknowledgement:

1. Operator click or auto/manual push initiation.
2. HTTP request start and response.
3. Server broadcast start and WebSocket send.
4. Projection receive.
5. Projection DOM/render handling.
6. Actual paint acknowledgement.
7. Operator acknowledgement received.

Inspect `broadcast()`, screen-state persistence, presentation history and vMix side effects. If any ancillary or persistence work blocks the time-critical display path, quantify it first and move it only with consistency and recovery behaviour covered by tests.

Required tests:

- Same machine, two Chrome tabs.
- Same machine, separate browser windows.
- Operator PC and PC 2 on the same LAN/Wi-Fi.
- Projection page foregrounded and full-screen on the physical projector.
- Rapid consecutive pushes, reconnect, tab refresh, offline/online transitions.
- Ensure the operator's displayed reference and the physical output agree.

Do not claim the 14-second delay is fixed from a headless browser test. The 23 ms median/42 ms p95 from the earlier projection branch is synthetic-browser evidence only. Establish an actual physical/LAN baseline.

### P1 — Audio and AI provider reliability

Reuse the audio branch selectively; preserve speech-time ordering, serial audio chunk order, duplicate suppression, Stop/Start cleanup and stale-session protection.

Distinguish these separate operations and timings:

- Chrome SpeechRecognition caption arrival;
- audio capture and PCM worklet chunk creation;
- Whisper/Groq transcription request and queue delay;
- Groq/other AI scripture detection request;
- local parser and verse retrieval;
- projection request and paint.

The observed `Groq detection failed: Request timed out.` must be diagnosed at its actual route/provider boundary. An AI timeout must fail closed and must not block a deterministic exact parser result, fabricate a verse, or promote a weak local hint into an explicit reference. Give AI work a bounded timeout and log phase labels/durations only.

Do not introduce uncontrolled parallel transcription requests that reorder speech. Preserve the distinction between primary transcription, caption-gap recovery and redundant double-check requests.

## 4. Instrumentation and privacy

Add phase timings before attempting broad performance refactors. Use `performance.now()` on each browser process and monotonic server timing where possible. For different physical computers, report per-process durations and acknowledgements; do not subtract wall-clock timestamps across machines.

Log duration, phase, request/trace ID and outcome category only. Do not persist audio, full sermon transcripts, API keys, raw provider payloads or unnecessary Bible text in telemetry. Use in-memory diagnostic buffers or local opt-in reports unless owner approval is obtained for persistence.

Provide one concise diagnostic summary for manual lookup, translation switch, live caption path, Whisper path, AI detection path and projection. Each needs count, median, p95, maximum and failure/timeout count.

## 5. Required regression and acceptance gates

Run on the actual integration branch, not only an isolated worktree:

- `npm test`
- `npm run test:browser`
- full catalogue tests against a disposable copy of the relevant 57-edition test library;
- all parser punctuation and reference correction tests;
- all existing audio, screen-guard, navigation, duplicate and translation regression tests;
- actual Mac microphone/caption/Whisper rehearsal;
- actual operator → PC 2 → projector push/render rehearsal.

Do not hide or weaken failing tests. A test-environment failure must be documented with the failing test name, cause and evidence; product defects must be fixed. Do not declare full acceptance when a suite is failing or has not been run.

Acceptance principles:

- No rejected or corrected-away reference remains actionable.
- No implicit finder/quote/rolling-AI result auto-pushes.
- No punctuation-induced verse corruption.
- No stale speech result replaces newer instructions.
- Manual exact-reference lookup returns one visible outcome per submission and cannot duplicate requests.
- Local translation switching is exact, range-safe and race-safe.
- Provider failures are explicit and fail closed.
- Projection latency is measured through actual paint on the target display.
- The active Bible database and installed application remain untouched until owner-approved deployment.

Performance targets are goals, not presumed results: local warm lookup p95 <250 ms; local warm translation switch p95 <350 ms; manual push to painted LAN projection p95 <250 ms. If real hardware cannot meet them, report measured results and bottleneck rather than claiming success.

## 6. Worktree and integration rules

Before changing files:

1. Record `git status --short --branch`, `git rev-parse HEAD`, all worktrees and their branches.
2. Do not reset, stash, overwrite or switch an active Claude worktree.
3. Work in a dedicated reliability worktree based on `integration/v1.12.1-rc`.
4. Compare divergent arbitration commits individually and test behaviour before cherry-picking.
5. Integrate the two independent assistant QA branches selectively; do not merge them wholesale.
6. Keep changes focused and commit each tested layer.

Never modify `main`, release tags, packaged installers, live app data, `db/bible.db`, packaged user databases, Bible archives/import ZIPs, translation licensing guards or the running v1.12.0 installation.

Do not change Node runtime, CI workflow activation, Lushly defaults, About copy, branding or deployment as part of this reliability task unless separately authorised.

## 7. Required report before requesting integration

Provide:

1. Exact starting SHA and worktree path.
2. Each issue reproduced and its root cause, supported by code or trace evidence.
3. Files changed, with rationale.
4. New and existing regression tests with exact counts and exit codes.
5. Before/after timing distributions on the same environment.
6. Physical microphone and PC 2/projector test outcome, or clearly marked `NOT RUN`.
7. Remaining defects and limitations.
8. Branch name and commit SHAs.

**No merge, installation, database replacement, release, publication or deployment without explicit owner approval.**

## 8. Immediate next action

Start with a read-only inventory on `integration/v1.12.1-rc`. Establish the dedicated working branch from that SHA. Reconcile the divergent `chatgpt/reference-arbitration-v1.12.1` work commit by commit. Then add/reconcile the punctuation and correction tests before changing parser or route code. Keep the benchmark read-only and run it against the owner's real database only with explicit owner instruction and the supplied read-only command.
