# Scripture conformance regression suite

This branch is a **test-first acceptance suite**. It adds tests only; it does not modify `services/parser.js`, `routes/detect.js`, or the Operator UI.

## Scope

- Punctuation at the end of spoken number words must not change the chapter or verse.
- Hyphenated spoken numbers and multiple references in one sentence must remain stable.
- Verse ranges must retain their start and end after punctuation normalisation.
- A reference explicitly rejected by the preacher must not be actionable.
- A correction must retract earlier rejected references and retain the final positive citation.

## Why the suite exists

The v1.12.1 integration audit already recorded a punctuation defect in `normaliseNumbers()`: punctuated forms such as `John chapter three verse sixteen.` and `Romans chapter eight verse twenty eight.` were parsed as the wrong verse. The audit recommended handling trailing punctuation and hyphenated number words.

The correction tests add a separate product requirement raised during live testing: when the preacher says a reference is wrong and replaces it, the old references must not remain in the operator queue as actionable passages.

## Run

```bash
node --test test/scripture-conformance.test.js
```

The route-level tests launch an isolated server and make a SQLite online backup into a temporary test-data directory. They do not point the server at the active database. They expect the repository's `sqlite3` CLI, consistent with the existing test runner's database-copy procedure.

## Baseline expectation

Some cases are expected to fail against the unmodified integration baseline. These are acceptance tests for the critical reliability implementation, not a claim that the current branch already fixes the defects. Keep the failing assertions until the corresponding production fixes are implemented and the tests pass.

## Boundaries

No Bible data, translations, indexes, production routes, parser implementation, release tags, or installed application are modified by this branch.
