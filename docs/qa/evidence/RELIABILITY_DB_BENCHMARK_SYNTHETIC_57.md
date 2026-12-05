# Read-only lookup benchmark — synthetic 57-edition scale

**Status:** executed and independently reproduced on a synthetic SQLite fixture; not run against the owner's Bible database.

**Environment:** Node `v22.16.0`, built-in `node:sqlite`. The fixture contains 2,100,963 synthetic verse rows across 57 synthetic editions and occupies 263,954,432 bytes (251.7 MiB). It contains no publisher Bible text and is not the user's Bible database.

**Command executed:**

```bash
node scripts/qa/reliability-db-benchmark.js --db /path/to/full-scale-57-editions.db --iterations 3 --all-translations
```

## Results

| Metric | Current `book = ?` | Candidate `book_num = ? AND book = ?` |
|---|---:|---:|
| Reference/edition pairs compared | 912 | 912 |
| Timed lookup observations | 2,736 | 2,736 |
| Median | 1.859 ms | 0.014 ms |
| p95 | 2.449 ms | 0.033 ms |
| Maximum | 52.000 ms | 0.981 ms |

Median ratio: **132.79×** in this synthetic fixture only.

## Query plans

Current:

```text
SEARCH verses USING INDEX idx_lookup (translation=?)
USE TEMP B-TREE FOR ORDER BY
```

Candidate:

```text
SEARCH verses USING INDEX idx_lookup (translation=? AND book_num=? AND chapter=? AND verse<?)
USE TEMP B-TREE FOR ORDER BY
```

The only lookup index in the fixture was confirmed to have the columns `translation, book_num, chapter, verse`, in that order. The candidate retained `book = ?` as an exact-name correctness guard.

## Correctness and safety

- 912 reference/edition pairs were compared across 16 representative Old and New Testament references and 57 synthetic editions.
- Result mismatches: **0**.
- Books with inconsistent numeric identifiers: **0**.
- Numeric book identifiers with multiple book labels: **0** in this full-scale fixture.
- Database SHA-256 before and after benchmark was identical: `196b6d40cb21e91acc517822cb249c064eb7918a44cf3b2f45c362b91148877b`.
- The database was opened through SQLite read-only mode; no rows, indexes, or schema were modified.
- The benchmark's focused regression test passed **2/2** on Node 22.16.0.

## Interpretation and limitations

This confirms that, on a large synthetic fixture with only the composite lookup index, adding `book_num = ?` lets SQLite use the existing index much more selectively than filtering by `book = ?` alone. The exact `book = ?` condition remains in place so a different label sharing the same book number cannot satisfy the lookup.

This is **not** a production performance claim. The actual `db/bible.db` used by the owner must still be benchmarked with the same script. Its real indexes, imported book labels, row distribution, SQLite engine, warm/cold cache and machine will affect the result. The 132.79× ratio must not be presented as an expected product speedup.
