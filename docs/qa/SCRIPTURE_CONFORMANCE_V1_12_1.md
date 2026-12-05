# Scripture conformance regression suite

This branch is a **test-first acceptance suite**. It adds tests only; it does not modify `services/parser.js`, `routes/detect.js`, or the Operator UI.

## Scope

- Punctuation at the end of spoken number words must not change the chapter or verse.
- Hyphenated spoken numbers and multiple references in one sentence must remain stable.
- Verse ranges must retain their start and end after punctuation normalisation.
- A reference explicitly rejected by the preacher must not be actionable.
- A correction must retract earlier rejected references and retain the final positive citation.

## Why the suite exists

The v1.12.1 integration audit documented a punctuation defect in `normaliseNumbers()`: punctuated forms such as `John chapter three verse sixteen.` and `Romans chapter eight verse twenty eight.` were parsed as the wrong verse. The audit recommended handling trailing punctuation and hyphenated number words.

The correction tests cover a separate product requirement: when the preacher says a reference is wrong and replaces it, the old references must not remain in the operator queue as actionable passages.

## Run safely

Run through the repository's existing disposable-database test runner:

```bash
npm test
```

Do **not** run this file directly with `node --test` against a normal working copy. The parser lazily opens the Bible database, and the Bible service performs startup cleanup on open. `npm test` first creates a transactionally consistent temporary copy, so the owner database remains untouched.

The route-level tests also create a separate temporary server data directory with `sqlite3 .backup`. They require the same `sqlite3` CLI already used by `scripts/run-tests.js`.

## Baseline expectation

Some cases are expected to fail against the unmodified integration baseline. These are acceptance tests for the critical reliability implementation, not a claim that the current branch already fixes the defects. Keep the failing assertions until the corresponding production fixes are implemented and the tests pass.

## Boundaries

No Bible data, translations, indexes, production routes, parser implementation, release tags, or installed application are modified by this branch.
