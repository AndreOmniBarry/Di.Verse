# Read-only Bible lookup benchmark

This utility compares the current `book = ?` predicate in `services/bibleDb.js` with an equivalent `book_num = ?` predicate against the existing `idx_lookup(translation, book_num, chapter, verse)` index.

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
- The `bookNumberPlan` should show useful use of `idx_lookup` on translation, book number and chapter.
- Compare latency only on the same machine and database file.
- The synthetic test validates the benchmark utility and its read-only property; it does not establish a production speedup.

The utility measures the SQLite lookup only. It does not measure speech recognition, HTTP handling, online translation services, or projection rendering.

## Test

```bash
node --test test/reliability-db-benchmark.test.js
```
