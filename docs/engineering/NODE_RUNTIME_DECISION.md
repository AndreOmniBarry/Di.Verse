# Node.js runtime: Node 22 → Node 24 or Node 26 (for decision)

Status: **for decision. Nothing is changed.** The packaged apps still carry
Node 22 (`scripts/build-apps.js`: `NODE_MAJOR = '22'`), and no workflow,
package file or installer has been modified. Facts checked on 5 December
2026.

Your stated priority is reliable support for **both Intel and Apple silicon
Macs**, not the newest major version. The comparison is written against that.

## Recommendation

**Move the packaged apps to Node 24 LTS in Q1 2027, before Node 22's end of
life on 30 April 2027. Re-evaluate in late 2027.**

- **Node 24 supports both Macs at the top tier for its whole planned life.**
  Its official platform table lists macOS x64 (Intel) and arm64 (Apple
  silicon) as Tier 1, macOS 13.5 or later, until its end of life on
  30 April 2028.
- **Node 26 lives a year longer, but its Intel support is already weaker.**
  It lists Intel Macs as Tier 2 "until early 2028". The Node project's
  test provider stops offering Intel Macs then, so from early 2028 Intel
  becomes experimental: Node 26 binaries would still run on Intel Macs, but
  untested. Apple silicon stays Tier 1 until 30 April 2029.
- **Late 2027 is the natural point to decide about Intel.** macOS 26 Tahoe
  is the last macOS for Intel Macs, and the Node project stops testing on
  Intel in early 2028. By late 2027 you'll know whether the church
  workstation (and any other machine you support) is still Intel. If it is,
  the choice then is to stay on Node 24 until April 2028 and retire Intel
  support, or to accept untested Node 26 binaries on Intel. If all Macs are
  Apple silicon by then, move to Node 26 (or 28).

Node 26 now would not buy reliability on Intel. It buys one more year on
Apple silicon, at the cost of a weaker Intel tier from the start.

## Comparison

| | Node 22 (today) | Node 24 | Node 26 |
|---|---|---|---|
| Status today | Maintenance LTS | Maintenance LTS since 20 Oct 2026 | Active LTS since 28 Oct 2026 |
| Security fixes until | **30 Apr 2027** | **30 Apr 2028** | **30 Apr 2029** |
| Latest release (5 Dec 2026) | 22.23.5 (11 Nov 2026) | 24.23.0 (30 Nov 2026) | 26.14.0 (30 Nov 2026) |
| **Intel Mac (x64)** | Tier 1 | **Tier 1** | **Tier 2 until early 2028, then experimental (untested universal binaries)** |
| **Apple silicon (arm64)** | Tier 1 | Tier 1 | Tier 1 |
| Minimum macOS, as documented | 11.0 | 13.5 | 13.5 |
| Minimum macOS, read from the binaries | 11.0 (x64 and arm64) | 13.5 (x64 and arm64) | 13.5 (x64 and arm64) |
| Windows | x64 Tier 1, Windows 10 / Server 2016 or later | the same | the same |
| Windows on Arm | arm64 Tier 2 (Di.Verse ships x64, which runs emulated) | the same | the same |
| Bundled SQLite (`node:sqlite`) | 3.54.1, stability 1.1 "active development", prints an "experimental" warning | 3.54.1, stability 1.2 "release candidate", no warning | 3.54.1, stability 1.2 "release candidate", no warning |
| Bundled npm | 10.9.9 | 11.21.3 (holds back install scripts until approved) | 11.21.3 (the same) |
| Playwright 1.63 (tests only) | supported (`node >= 20`) | supported | supported |
| Di.Verse unit tests (Linux) | 265 pass, 3 skipped, 0 fail | 265 pass, 3 skipped, 0 fail | 265 pass, 3 skipped, 0 fail |
| Di.Verse browser gates (Linux) | 12/12, Lushly 7/7 | 12/12, Lushly 7/7 | 12/12, Lushly 7/7 |
| `scripts/build-apps.js` with `DIVERSE_NODE_MAJOR` | ships today | builds unchanged (24.23.0; Mac zip 96 MB, Windows 52 MB) | builds unchanged (26.14.0; Mac zip 106 MB, Windows 55 MB) |

Tier definitions (Node's BUILDING.md): Tier 1 and Tier 2 platforms both have
full test coverage, and test failures on either block a release. On Tier 2,
"infrastructure issues may delay the release of binaries". Experimental
platforms are not tested, and failures don't block releases.

### Minimum macOS, in practice

All three are above what Di.Verse needs for Chrome (macOS 13, see
`docs/design/ABOUT_PROPOSAL.md`), with one gap. **Node 24 and 26 need macOS
13.5, not 13.0.** A Mac on macOS 13.0–13.4 runs Chrome, but would not start
the packaged Di.Verse after the move. Ventura's own updates go to 13.7.8, so
in practice this means "keep Ventura updated". The packaged app's
`Info.plist` should then say `LSMinimumSystemVersion` 13.5 (it says 11.0
today), so that macOS refuses to open it with a clear message rather than
the bundled Node failing silently.

### Intel and Apple silicon, in practice

Di.Verse already ships both Mac architectures: the app carries `node-arm64`
and `node-x64`, and `packaging/mac/launcher.sh` picks one with `uname -m`.
Neither option changes that. What changes is how well upstream tests the
Intel binary:

- **Node 24:** Intel is tested on every release until April 2028. The
  test provider's early-2028 Intel cut-off may leave Node 24's final
  months untested on Intel. Node 24's table does not say this; Node 26's
  footnote describes the cut-off.
- **Node 26:** tested on Intel until early 2028, then experimental.
- **Intel Macs top out at macOS 26 Tahoe** (macOS 27 needs Apple silicon).
  Tahoe is in Apple's current security rounds.

Shipping a different Node major per architecture (for example 26 on Apple
silicon, 24 on Intel) is possible with the current launcher, but it doubles
what has to be tested on every release. It's not recommended.

## What a move involves (either version)

Not done. For the decision only.

1. `scripts/build-apps.js`: `NODE_MAJOR` from `'22'` to `'24'`. The script
   already accepts `DIVERSE_NODE_MAJOR` and takes the newest LTS release of
   that major from nodejs.org, checked against its published SHA-256.
2. `packaging/mac/Info.plist`: `LSMinimumSystemVersion` 11.0 → 13.5.
3. `package.json`, for anyone running from source with npm 11.21 or later:
   `"allowScripts": { "better-sqlite3@12.11.1": true }`. Without it, npm
   skips building the optional `better-sqlite3` add-on. The packaged apps
   don't use the add-on (they use `node:sqlite`), but the test suite checks
   both engines, and 10 tests fail without it. The entry names an exact
   version, so it has to follow each upgrade of the add-on.
4. CI: `setup-node` 22 → 24 in the workflows, and an Intel Mac leg (see
   `docs/engineering/CI_RELEASE_GATE.md`).
5. Docs: the About line ("Node.js 22"), `SETUP.md`, and the rehearsal guide.
6. Before release, on real hardware: the packaged app on an **Intel Mac**,
   an **Apple silicon Mac** and **Windows 10/11 x64**. Install, open, the
   rehearsal checklist steps 1–12, and Projection on a second display.

No database migration is needed. All three runtimes bundle SQLite 3.54.1,
and each opened the real Bible database read-only with the same result (6
translations, 186,560 verses). Rolling back to Node 22 reads the same files.

## Regression evidence

Each runtime was run against a clean copy of this branch: the official
Linux x64 build from nodejs.org, checked against its SHA-256, and a fresh
`npm ci`. The working tree's own `node_modules` was not used, and the
packaged runtime was not changed.

| Run | Node 22.23.5 | Node 24.23.0 | Node 26.14.0 |
|---|---|---|---|
| `npm test` | 265 pass, 3 skipped, 0 fail | 265 pass, 3 skipped, 0 fail | 265 pass, 3 skipped, 0 fail |
| Browser gate, default (12 suites) | 12 / 12 | 12 / 12 | 12 / 12 |
| Browser gate, `--ui=lushly` (7 suites) | 7 / 7 | 7 / 7 (all 9 page loads in Lushly) | 7 / 7 (all 9 page loads in Lushly) |
| Packaged with `build-apps.js`: Mac `node-arm64` / `node-x64` read back | 11.0 / 11.0 | arm64 13.5 / x86_64 13.5 | arm64 13.5 / x86_64 13.5 |
| Mac binaries: architecture and minimum macOS (Mach-O header) | x86_64 11.0 · arm64 11.0 | x86_64 13.5 · arm64 13.5 | x86_64 13.5 · arm64 13.5 |
| `node:sqlite` on the real Bible database | 3.54.1, ok | 3.54.1, ok | 3.54.1, ok |

The first Node 24 run used the shared `node_modules`, with an add-on built for
Node 22: 10 tests failed (`ERR_DLOPEN_FAILED`). After a clean install and
approving the add-on's build (item 3 above), all pass. That is the only code
or configuration difference found. The packages built for Node 24 and 26
were kept in the test environment only. They were not installed, published
or uploaded.

**Not covered here:** macOS and Windows themselves. These runs are on Linux.
The Mac and Windows evidence needs either the proposed CI legs (Apple silicon,
Intel and Windows runners) or the hardware checks in item 6.

## Sources

- Node.js release schedule: [schedule.json](https://github.com/nodejs/Release/blob/main/schedule.json)
  (v22 end 2027-04-30; v24 maintenance 2026-10-20, end 2028-04-30; v26 LTS
  2026-10-28, end 2029-04-30).
- Supported platforms:
  [v22.x BUILDING.md](https://github.com/nodejs/node/blob/v22.x/BUILDING.md)
  (macOS x64/arm64 ≥ 11.0, Tier 1);
  [v24.x BUILDING.md](https://github.com/nodejs/node/blob/v24.x/BUILDING.md)
  (macOS x64/arm64 ≥ 13.5, Tier 1);
  [v26.x BUILDING.md](https://github.com/nodejs/node/blob/v26.x/BUILDING.md)
  (macOS x64 ≥ 13.5, Tier 2 "until early 2028", footnote 8 on the Intel test
  infrastructure; arm64 Tier 1).
- Node 26 Intel tier change: [Node.js 26.3.0 release notes](https://nodejs.org/en/blog/release/v26.3.0);
  LTS: [Node.js 26.13.0 (LTS)](https://nodejs.org/en/blog/release/v26.13.0).
- `node:sqlite` stability: `doc/api/sqlite.md` on each branch
  ([v22.x](https://github.com/nodejs/node/blob/v22.x/doc/api/sqlite.md),
  [v24.x](https://github.com/nodejs/node/blob/v24.x/doc/api/sqlite.md),
  [v26.x](https://github.com/nodejs/node/blob/v26.x/doc/api/sqlite.md)).
- Release list and binaries: [nodejs.org/dist/index.json](https://nodejs.org/dist/index.json),
  with each `SHASUMS256.txt`.
- macOS 27 needs Apple silicon, Tahoe is the last for Intel: see the evidence
  table in `docs/design/ABOUT_PROPOSAL.md`.
