# Read-only lookup benchmark — synthetic 57-edition scale

**Environment:** Node `node:sqlite`; 2,100,963 synthetic verse rows; 57 synthetic editions; 306,479,104-byte database (292.3 MiB). This fixture was generated solely for performance testing. It contains no publisher Bible text and is not the user's Bible database.

**Command:**

```bash
node scripts/qa/reliability-db-benchmark.js --db /path/to/full-scale-57-editions.db --iterations 3 --all-translations
```

## Results

| Metric | Current `book = ?` | Candidate `book_num = ? AND book = ?` |
|---|---:|---:|
| Samples | 2,736 | 2,736 |
| Median | 1.836 ms | 0.015 ms |
| p95 | 2.296 ms | 0.037 ms |
| Maximum | 38.851 ms | 0.831 ms |

Median ratio: **122.4×** in this synthetic fixture.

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

Index columns confirmed:

```text
translation -> book_num -> chapter -> verse
```

## Correctness and safety

- 912 reference/edition pairs were compared across 16 representative references and 57 synthetic editions.
- Result mismatches: **0**.
- Books with inconsistent numeric identifiers: **0**.
- Numeric book identifiers with multiple book labels: **0** in this synthetic dataset.
- The database SHA-256 was identical before and after benchmarking.
- SQLite opened the database read-only; no rows, indexes, or schema were modified.

## Interpretation

This is strong evidence that filtering by `book_num` can use the composite index much more selectively than filtering by `book` alone. The candidate deliberately retains the exact canonical book-name condition to preserve current lookup semantics if imported data contains alternate labels.

This is **not** a production performance claim. The actual `db/bible.db` used by the owner must still be benchmarked with the same script. Only then should the application query be changed. The 122.4× ratio must not be presented as an expected product speedup.
