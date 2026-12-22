# Di.Verse Critical Reliability Programme: report

Specification: `CRITICAL_RELIABILITY_PROGRAMME.md` (branch `assistant/reliability-programme-spec-v1.12.1-rc`, `ea04c01`). Report structure follows the specification's section 7.

## Start and branch

| | |
|---|---|
| Base | `integration/v1.12.1-rc` at `691d653` |
| Worktree | `/home/user/diverse-reliability-v1.12.1` (cloud session; a dedicated worktree) |
| Branch | `claude/critical-reliability-v1.12.1`, pushed. **Not merged; no installation or deployment.** |
| Bible database used for tests | a disposable copy of the cloud test database (`fd23a044…`). **Not the owner's database.** No seed or import operations. |
| Runtime | Node 22, Playwright Chromium (headless) |

Commits, all on top of `691d653`:

| SHA | Content |
|---|---|
| `3e7ea9a` | inventory, arbitration reconciliation, failing acceptance tests (written before the fixes) |
| `6476e51` | P0: reference intent arbitration, retraction, auto-push eligibility |
| `78609fd` | P0: interim-to-final promotion, spoken queue order |
| `5615088` | P1: manual lookup guard, superseding, timeout, stage timings; DB benchmark tool imported unchanged |
| `ad3138d` | P1: edition change busy/completion state, timeout, timings |
| `c4ce58f` | P1: server push timings, unconfirmed-screen alert |
| `d290085` | P1: bounded AI detection that fails closed; AI and Whisper timings |

Inputs reviewed: `docs/reliability/INVENTORY.md` and `ARBITRATION_RECONCILIATION.md`. No input branch was merged:

| Input branch | How it was used |
|---|---|
| reference arbitration (`0bac069`) | 0 commits needed; all already in the base, in equal or stricter form |
| scripture conformance (`55ce197`) | test file imported unchanged |
| DB benchmark (`bcaef61`) | 4 files imported unchanged; production query **not** changed |
| audio (`0e09a51`), projection (`fa7e2ae`) | already contained in the base |

## Root causes and fixes

Details for each area are in `P0_SCRIPTURE_ACCURACY.md`, `P1_MANUAL_LOOKUP.md`, `P1_TRANSLATION_SWITCH.md`, `P1_PROJECTION.md` and `P1_AUDIO_AI.md`.

> **Superseded earlier in v1.12.2:** auto-push was removed completely. There is no auto-push control, state, saved preference or server `autoPushEligible` flag; every detection (explicit, implied, story, AI, spoken cue or edition request) only enters the operator review queue, and only an explicit operator action projects. The text below is kept as history.
>
> **Changed again in v1.12.2 (live intelligence):** automatic display is back under a much stricter rule, decided by the server (`services/confidence.js`), with an operator switch beside Push. Only a verse given to the church to follow, or a spoken instruction about the verse on screen, may go up by itself. See [LIVE_INTELLIGENCE_v1.12.2.md](LIVE_INTELLIGENCE_v1.12.2.md).

| Area | Root cause | Fix |
|---|---|---|
| Rejected or corrected references shown | The first parsed reference became the answer; nothing read what was said *about* a reference. | `services/intent.js` classifies each reference from the words around it (cited, rejected, corrected, mentioned, uncertain). Only cited references are actionable. |
| Rejected references stayed queued; late results revived them | No retraction, and no memory of rejections | A `retract` list in the response, plus rejection memory by speech time (`services/attention.js`). The Operator removes spoken queue cards for retracted references, and alerts (never clears on its own) if one is on screen. |
| Auto-push trusted confidence alone | Quote, finder and attention results and interim captions all qualified at ≥ 0.93. | Server-computed `autoPushEligible`: one named reference, final, current, with no correction in the utterance. Spoken-navigation auto-push is kept as approved, with its safeguards unchanged. |
| Queue order and interim results | Interim-then-final duplicate suppression dropped an eligible final result; references said one at a time landed in reverse order. | Promotion from interim to final; references kept in spoken order. |
| Manual lookup: duplicates, no feedback, an older answer could win | `quickGo()` had no in-flight guard, no pending state, no superseding and no timeout, and ignored the KJV fallback flag. | One guarded submission routine: the same text is ignored while in flight, newer text cancels the older lookup, pending state, 8 s timeout, visible failures. |
| Edition change: no busy state; a hung provider blocked asking again | No status display and no timeout | Busy/completion status and a 10 s limit. Newest-wins, ranges and refusal of fallback text were already correct. |
| Projection | No server-side timing; the operator was never told when a screen did not show a push | Server phase timings. Persistence before the send measured at about 1 ms: not a bottleneck, order unchanged. An alert when no screen confirms a push within 3 s. |
| AI timeout | Claude requests had no timeout (SDK default 10 minutes and 2 retries), and the AI layer had no deadline | 12 s per request, a 15 s deadline for the layer, failing closed with an explicit error |

## Files changed (`691d653..d290085`: 32 files, +2687 / −75)

**Production code**

| File | What changed |
|---|---|
| `services/intent.js` (new) | per-reference intent classifier |
| `services/parser.js` | `scan()` with token positions; `parse` and `parseAll` output unchanged |
| `services/attention.js` | cited and rejected memory |
| `services/latency.js` (new) | in-memory server timings |
| `services/claude.js` | provider timeouts |
| `routes/detect.js` | arbitration, `retract`, eligibility, AI deadline, `/detect/reset` |
| `routes/push.js`, `routes/transcribe.js`, `server.js` | timings; `GET /api/latency` |
| `public/operator/index.html` | auto-push gate, retraction, queue order, manual lookup routine, edition status, unconfirmed-screen alert, latency report with max and failures |

**Tests**

| File | Kind |
|---|---|
| `test/scripture-arbitration.test.js` | new |
| `test/scripture-conformance.test.js` | imported |
| `test/intent.test.js` | new |
| `test/ai-failclosed.test.js` | new |
| `test/reliability-db-benchmark.test.js` | imported |
| browser suites `scripture-arbitration`, `manual-lookup`, `translation-switch`, `projection-confirm` | new |
| `test/browser/screen-guard.js` | one expectation changed, owner-approved |
| `scripts/run-tests.js` | accepts specific test files |
| `scripts/run-browser-tests.js` | new suites added |

**Tooling and docs:** `scripts/qa/reliability-db-benchmark.js` (imported), plus the documents in `docs/reliability/` and `docs/qa/`.

## Tests and exit codes

| Run | Commit | Result | Exit |
|---|---|---|---|
| `npm test` (baseline) | `691d653` | 246 tests: 243 pass, 0 fail, 3 skipped | 0 |
| `npm test` with the new acceptance tests, before the fixes | `3e7ea9a` | 14 fail: 10 arbitration + 4 conformance (intended) | 1 |
| `npm test` | `78609fd` | 283 tests: 280 pass, 0 fail, 3 skipped | **0** |
| `npm run test:browser` | `78609fd` | 8/8 suites pass | **0** |
| `npm test` | `d290085` | 291 tests: 288 pass, 0 fail, 0 cancelled, 3 skipped | **0** |
| `npm run test:browser` | `d290085` | 11/11 suites pass (`listening`, `manual-lookup`, `mic-lifecycle` with 60 checks, `projection-confirm`, `regression`, `scripture-arbitration`, `screen-guard`, `sermon-virtualset`, `setup-database`, `translation-switch`, `translations`) | **0** |

The 3 skipped tests are the full-catalogue checks, which need the 57-edition library; the test database has 6 editions. No assertion was weakened. One expectation was changed, with owner approval: in `screen-guard`, several references in an unfinished utterance now stay queued in spoken order.

## Timings, before and after

All figures come from a headless browser on the same machine, against the cloud test database. They are **not** workstation, LAN or projector figures.

| Path | Before | After |
|---|---|---|
| Manual lookup, Enter ×3 and Show ×2 while in flight | 5 requests and up to 5 pushes | 1 request, 1 push |
| Manual lookup, submit → HTTP / → pushed (local) | not measured | median about 10 ms / about 15–18 ms |
| Push → painted (projection page) | median 23 ms, p95 42 ms (projection branch, synthetic) | median about 16–22 ms |
| Server push route / route → send | not measured | median 1.67 / 1.27 ms; p95 2.16 / 1.63 ms; max 8.6 / 7.6 ms |
| Verse SQL, current query vs `book_num` candidate (test DB with `ux_verse`) | — | 0.017 vs 0.019 ms median (no gain) |
| Verse SQL, same, without `ux_verse` | — | 1.117 vs 0.027 ms median (41×) |
| AI provider that never answers | request held without limit (test hangs) | ends at the deadline (15 s; 1.5 s in the test) |
| Edition change, provider that never answers | blocked asking for the same edition again | alert after 10 s; can ask again |

**On the seven-second manual-lookup delay.** A local lookup, push and paint takes tens of milliseconds, so SQLite and projection are ruled out as the cause. The likely combination is repeated unguarded lookups, an online edition (up to 2.5 s each), and a simultaneous edition switch. This is to be confirmed with the new stage timings on your workstation.

## Physical results

| Test | Result |
|---|---|
| Mac microphone, captions and Whisper rehearsal | **NOT RUN**: no workstation connected to this session |
| Operator → PC 2 → projector push and paint | **NOT RUN** |
| Full-catalogue tests (57 editions) | **NOT RUN**: needs a disposable copy of your library |
| DB benchmark against your database | **NOT RUN**: needs your instruction and your Mac |

Capture on the workstation:
- in the Operator console, `DiVerseLatencyReport()` and `DiVerseTraceLog()`;
- `GET /api/latency` from the operator computer;
- on PC 2, `DiVerseRenderLog()`.

## Remaining defects, limits and decisions

1. **Intent classifier limits.** It is phrase-based and English. Phrasings it does not know fall back to the old behaviour (`cited`); examples are "Not, John 3:16" and negation more than three filler words away. An anaphoric "that is not the passage" covers only the last 30 s.
2. **A 14 s projection delay is not reproduced.** The likely causes (a Wi-Fi stall, a half-open connection, a hidden tab) need the physical rehearsal. The new unconfirmed-screen alert makes it visible to the operator when it happens.
3. **Production verse SQL is unchanged.** Whether to change it depends on whether your database has `ux_verse`. The benchmark command is in `P1_MANUAL_LOOKUP.md`.
4. **Console lines print speech content** (`[Whisper:…]` transcription excerpts, `[Parser]` and `[PUSH]` references). This is pre-existing and nothing is persisted by Di.Verse. Your decision.
5. **The dropdown edition change applies to the next verse only.** That is existing behaviour, unchanged.

**Approval needed** before any integration into `integration/v1.12.1-rc`, merge, installation or deployment.
