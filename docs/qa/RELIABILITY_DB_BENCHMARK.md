# Read-only Bible lookup benchmark

This utility compares the current `book = ?` predicate in `services/bibleDb.js` with a candidate that filters on **both** `book_num = ?` and the exact canonical `book = ?`. The candidate can use the existing `idx_lookup(translation, book_num, chapter, verse)` index without allowing alternate book labels that share a numeric ID to satisfy a lookup.

It does **not** change the Bible database. It opens the selected database with SQLite read-only mode, verifies result equality, prints both query plans, and records latency distributions.

## Run

From the repository root:

```bash
node scripts/qa/reliability-db-benchmark.js
```

To inspect the packaged Mac database:

```bash
node scripts/qa/reliability-db-benchmark.js \
  --db "$HOME/Library/Application Support/Di.Verse/db/bible.db"
```

Include every installed non-AI edition (this may take longer):

```bash
node scripts/qa/reliability-db-benchmark.js --all-translations --iterations 2
```

## Interpretation

- The default sample covers up to four available editions from KJV, ASV, YLT, BBE, WEB, NKJV and NIV, across representative Old and New Testament references.
- A nonzero `resultMismatches` or `inconsistentBooks` result blocks adoption of the candidate query.
- The `indexes` section lists each index and its ordered columns. Confirm `idx_lookup` is `(translation, book_num, chapter, verse)` on the database being measured.
- The `bookNumberPlan` should show useful use of `idx_lookup` on translation, book number, and chapter. The SQL also retains the exact book-name filter as a correctness guard.
- The test fixture deliberately includes an alternate `Psalm` label with the same number as `Psalms`; the candidate must not return that row for a `Psalms` lookup.
- Compare latency only on the same machine and database file.
- The synthetic test validates the benchmark utility and its read-only property; it does not establish a production speedup.

The utility measures the SQLite lookup only. It does not measure speech recognition, HTTP handling, online translation services, or projection rendering.

## Test

```bash
node --test test/reliability-db-benchmark.test.js
```
