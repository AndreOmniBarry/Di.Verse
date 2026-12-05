# P1: changing edition

Branch `claude/critical-reliability-v1.12.1`. The test is `test/browser/translation-switch.js`, run against the real Operator page and server. It was written before the fix.

| Requirement | Before | Now |
|---|---|---|
| Visible passage stays stable during the change | already held | unchanged |
| Newest request wins; an older, slower answer cannot overwrite it | already held (`switchSeq`) | unchanged |
| Ranges kept (John 3:16-18 stays 16-18) | already held | unchanged |
| Fallback (KJV) text never labelled as the requested edition | already held (refused, alert, screen unchanged) | unchanged |
| Immediate busy state, visible completion or failure | **missing**: transcript lines only | `aria-busy` on the edition list and a status beside it ("Loading ASV…", then "ASV ✓" or "ASV not loaded") |
| A request that never answers | **blocked**: no timeout, and every later request for the *same* edition was ignored while the first hung (`switchingTo`) | 10 s limit; then an alert, the screen left unchanged, and the same edition can be asked for again |
| Local lookup told apart from online retrieval | **missing**: one total | `translation.fetch.local` and `translation.fetch.online`, plus `translation.switch` with timeout and error counts. `e2e.pushToPainted` already covers projection. |

The dropdown still changes only the next verse, as before. Only a spoken edition request re-shows the verse on screen. That behaviour is unchanged.

**Timings.** Measured on a headless browser on the same machine, against the cloud test database; these are not workstation figures. A local edition switch takes tens of milliseconds. The figures the test prints include its own deliberately delayed requests (50–1000 ms) and a deliberate timeout.

**Not changed.**
- The production SQL (see `P1_MANUAL_LOOKUP.md`).
- Server-side provider code.
- The licensing guards.
