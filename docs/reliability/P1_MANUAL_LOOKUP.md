# P1: manual lookup and the database benchmark review

Branch `claude/critical-reliability-v1.12.1`. Reported fault: "typing
`exo 14:14` and pressing Enter produced no immediate visible response; Show
was clicked several times; the result appeared about seven seconds later,
while the translation was also being changed."

## What the browser test reproduced before the fix

`test/browser/manual-lookup.js` drives the real Operator page and server. It was written before the fix.

| Case | Before the fix | Root cause |
|---|---|---|
| Enter ×3 and Show ×2 while one lookup is in flight | **5 requests** for one submission | `quickGo()` had no in-flight guard. Every press started a new lookup and a new push. |
| Pending state | none: Show stayed enabled, and the box was not marked busy | No pending UI existed. |
| A newer submission while an older one is slow | **the older answer replaced the newer one on screen** (John 3:16 over Romans 8:28) | No superseding. The last answer to *arrive* won. |
| A request that never answers | no timeout and no message | No timeout on the lookup. |
| An edition that can't give the verse (NIV, not installed) | KJV shown **silently** | The server returns KJV with `fallback: true` and a reason. `quickGo()` ignored the flag; `manualSearch()` reported it. |
| Stage timings | not recorded | Only push-to-painted was traced. |
| Invalid input, a missing verse, a network failure, all reference forms | already correct | No change needed. |

Enter and Show already called the same routine (`quickGo()`), and that is unchanged. No second listener was added; the test asserts there is exactly one keydown listener on the box.

## What changed (`public/operator/index.html`)

**`quickGo()` is one guarded submission routine:**
- the same text submitted again while it is in flight is ignored;
- different text cancels the older lookup (`AbortController`), and its answer is discarded;
- Show is disabled and labelled "Looking up…" at once, and both the box and the button get `aria-busy`;
- an 8 s timeout ends with a visible message;
- a network failure, an invalid or missing reference, and a fallback edition are each reported;
- the typed text is cleared only after the result is accepted, and only if it was not edited in the meantime.

**Other changes:**
- `phraseSearch()` and `fetchVerseFast()` accept the same cancellation signal. Existing callers are unchanged.
- `manualSearch()` (the book/chapter/verse form) ignores the same reference submitted again while it is in flight.
- **Stage timings**, locally and as durations only:
  - `manual.http` (submit → answer);
  - `manual.submitToRendered` (queued);
  - `manual.submitToPushed`;
  - `manual.form`;
  - `manual.phraseSearch`;
  - the existing `e2e.pushToPainted` and `e2e.screenPaint`.
- `DiVerseLatencyReport()` now gives count, median, p95, **maximum** and **failures by kind** (`timeout`, `network`, `not found`, `error`), as the spec's diagnostic summary requires.

## Timings

Measured on a headless browser, on the same machine as the server, against the cloud test database. **These are not workstation figures.**

| Stage | Median |
|---|---|
| submit → HTTP answer | about 10 ms |
| submit → pushed | about 15–18 ms |
| push → painted (projection page) | about 16–17 ms |

The p95 and maximum values printed by the test include its own deliberately delayed requests (600–800 ms) and are not product cost.

**What this says about the seven seconds.** A local lookup, push and paint takes tens of milliseconds, so a 7 s delay was not SQLite and not projection. Several things together could explain it:

- five unguarded lookups and pushes from repeated clicks;
- an active edition that has to be fetched online, which waits up to 2.5 s before KJV is used, per lookup;
- a translation switch running at the same time.

**This is a hypothesis.** It is confirmed only by `DiVerseLatencyReport()` captured on your workstation during a rehearsal. The report now carries every manual stage needed to settle it.

## Database benchmark branch review

`assistant/reliability-db-benchmark-v1.12.1` at `bcaef61`: 14 commits, 4 files, read-only. The files were brought in unchanged (`git checkout bcaef61 -- <files>`, no merge or history):

- `scripts/qa/reliability-db-benchmark.js`
- `test/reliability-db-benchmark.test.js` (2/2 pass)
- `docs/qa/RELIABILITY_DB_BENCHMARK.md`
- `docs/qa/evidence/RELIABILITY_DB_BENCHMARK_SYNTHETIC_57.md`

**Review.**
- The tool's "current" SQL matches `localVerse()` in `services/bibleDb.js` (non-AI branch).
- It opens the database read-only, checks that both queries return the same rows, and reports query plans, indexes, latency and book-label aliases.
- The candidate query keeps `book = ?` as an exact-name guard, which is correct.

**The finding the branch's evidence misses.** The synthetic 57-edition fixture had only `idx_lookup (translation, book_num, chapter, verse)`. Real databases built by `db/seeds/seedBible.js` also have `ux_verse UNIQUE (translation, book, chapter, verse)`. That index fully serves the current `book = ?` query. The app's own schema setup (`initSchema` in `services/bibleDb.js`) creates only `idx_lookup`. So whether a database has `ux_verse` depends on how it was built.

Measured on scratch copies of the cloud test database (4 editions, 20 iterations, 64 reference/edition pairs; SHA-256 identical before and after; 0 result mismatches):

| Copy | Current `book = ?` median / p95 / max | Candidate `book_num = ? AND book = ?` | Ratio | Current plan |
|---|---|---|---|---|
| with `ux_verse` (as seeded) | 0.017 / 0.026 / 0.179 ms | 0.019 / 0.027 / 0.572 ms | 0.89× | `ux_verse (translation, book, chapter, verse<)` |
| `ux_verse` removed | 1.117 / 1.245 / 4.086 ms | 0.027 / 0.049 / 0.226 ms | 41× | `idx_lookup (translation=?)` only |

**Conclusions:**
1. The candidate query helps **only** on a database without `ux_verse`. The synthetic 132× figure must not be read as an expected speed-up.
2. Even in the slow case a lookup costs about 1–2 ms, which cannot explain a seven-second delay.
3. **The production query is unchanged**, as you instructed.

**What I need from you (on your Mac).** This reads your database only; it changes nothing:

```bash
node scripts/qa/reliability-db-benchmark.js \
  --db "$HOME/Library/Application Support/Di.Verse/db/bible.db" --all-translations --iterations 3
```

The `indexes` section shows whether `ux_verse` is present. With it, there is nothing to gain. Without it, the candidate query, or adding `ux_verse` through a reviewed migration, would remove a millisecond-scale cost per lookup. Either change would need your approval first.
