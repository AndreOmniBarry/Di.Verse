# `chatgpt/reference-arbitration-v1.12.1`: commit-by-commit reconciliation

Branch: `chatgpt/reference-arbitration-v1.12.1` at `0bac069`, from merge-base
`df756d8` (`release/v1.12.0-rc2`). It has 5 commits, touches only
`routes/detect.js` and `services/attention.js`, and adds no tests.
Compared against `integration/v1.12.1-rc` at `691d653`.

**Result: nothing is cherry-picked.** The net behaviour of all five commits
is already in `691d653`, in an equal or stricter form, and RC tests cover it.

| Commit | What it does | In 691d653? | Evidence |
|---|---|---|---|
| `4a917be` order cross-utterance context by heard time | `services/attention.js`: memory keyed to `heardAt`; `observe()`, `normaliseHeardAt()`, guarded `noteBook`, `pendingBook`, `clearBook`, `noteCandidates`, `completes`, `pending` | **Yes.** Patch-identical (`git cherry` lists it as already applied). The RC also exports `isCurrent`. | `services/attention.js`; `test/attention.test.js` |
| `f52126d` prevent late speech from corrupting reference context | `routes/detect.js`: computes `heardAt`, gates every attention read and write on `contextIsCurrent` | **Yes.** `routes/detect.js:34–40, 99, 109, 122, 202, 275, 285, 363`. | `test/natural-detect-route.test.js` (late result cases) |
| `4a6c3da` discard out-of-order recognition results | Rolling-AI requests excluded from context. Stale results answered `type: 'none'`. | **Partly, by design.** The AI exclusion is present and stricter: `!req.body.ai && !interim && attention.observe(heardAt)` (line 40) also excludes interim captions. The discard was itself reverted by the next commit on the same branch. | `routes/detect.js:40` |
| `873bc03` preserve stale references as queue suggestions | Reverts the discard: a stale result keeps its reference for the queue | **Yes**, as the net effect with `0bac069`. | `routes/detect.js:45–52` |
| `0bac069` mark late references as queue-only | `result.stale = true` when not current | **Yes**, with one refinement. The RC tests `!attention.isCurrent(heardAt)` rather than `!contextIsCurrent`, so an in-order interim caption is not mislabelled stale. | `routes/detect.js:49–51`; `test/natural-detect-route.test.js:129, 155` (`late.stale === true`) |

## How the Operator treats a stale result (691d653)

`public/operator/index.html`, `handleDetection()`. A result with
`stale: true`:

> **Superseded earlier in v1.12.2:** auto-push was removed completely. There is no auto-push control, state, saved preference or server `autoPushEligible` flag; every detection (explicit, implied, story, AI, spoken cue or edition request) only enters the operator review queue, and only an explicit operator action projects. The text below is kept as history.
>
> **Changed again in v1.12.2 (live intelligence):** automatic display is back under a much stricter rule, decided by the server (`services/confidence.js`), with an operator switch beside Push. Only a verse given to the church to follow, or a spoken instruction about the verse on screen, may go up by itself. See [LIVE_INTELLIGENCE_v1.12.2.md](LIVE_INTELLIGENCE_v1.12.2.md).

- is never auto-pushed (`!detection.stale && autoPush …`, line 1535);
- never switches the translation (line 1512);
- never re-listens (line 1485);
- does not extend the reading window (line 1579);
- is announced in the transcript: "Earlier speech result — kept in the
  queue for review; it will not change the live screen or translation."
  (line 1523).

## Gaps this branch did not address

Neither the RC nor the arbitration branch handles these. They are taken up
in P0:

- the **content** of a current utterance: negation, rejection, correction
  and replacement ("not John 3:16; I mean John 3:17");
- **retracting** queue items that later speech rejects;
- a **stale result that reintroduces** a reference the newer speech has
  rejected (specification scenario 7). Today it becomes a queue
  suggestion; it must not reappear once rejected.
