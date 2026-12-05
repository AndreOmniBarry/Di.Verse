# CI evidence and a proposed release gate

Status: **proposal. Nothing is activated.** The proposed workflow is
`docs/engineering/ci/release-gate.proposed.yml`. GitHub runs only files under
`.github/workflows/`, so it can't run from where it is. No existing workflow
was changed. Checked on 5 December 2026.

## Why the Lushly commits have no runs or checks

**The gate so far is local only.** The Lushly validation results come from
running the scripts in the test environment, not from GitHub Actions.

GitHub reports, for the two latest commits on `design/lushly-validation`
(b357bfd, fc54fde): **0 check runs and 0 commit statuses.** The reason is the
triggers, not a failure:

| Workflow (on this branch) | Runs on | Runs for `design/**` or `integration/**`? |
|---|---|---|
| `stable-release.yml`, "Di.Verse stable release" | push to `main` or `release/**`; pull request into `main` | **No** |
| `dependency-refresh.yml` | push to `release/v1.11.0`, when the package files change | No |

GitHub's run history agrees:

| Branch | Workflow runs, ever |
|---|---|
| `design/lushly-validation` | 0 |
| `design/lushly-migration` | 0 |
| `integration/v1.12.1-rc` | 0 |
| `main` | 4, the latest on 27 Nov 2026 (success) |
| `release/v1.12.0-rc2` | the most recent runs, 1 Dec 2026 (success) |

There are no pull requests for these branches either (none was asked for), so
the `pull_request` trigger never fired.

Two smaller findings:

- GitHub lists a third active workflow, "Di.Verse tests"
  (`.github/workflows/test.yml`, registered 24 November 2026). That file is
  not on `main` or on this branch, so it can't run for them. It was probably
  added on a branch that has since moved on. It's harmless, but worth
  tidying so the list matches the repository.
- The repository's Actions settings could not be read from this environment
  (the API path is blocked here). Runs exist, so Actions is enabled.

## Gaps in the existing workflow, for a Lushly release

`stable-release.yml` is a sound base. These gaps matter for a Lushly or
runtime release:

1. **The Lushly gates have never run in CI.** `main` does not contain Lushly,
   and the workflow never runs on the branches that do. When it does run,
   it covers only the default browser gate: no `--ui=lushly`, no `--size`.
2. **No Intel Mac.** The `packages` job builds on `macos-15`, which is Apple
   silicon. It builds the Intel binary into the app but never runs it.
3. **No Windows test.** The Windows package is built on macOS and only its
   zip is checked.
4. **Publishing lives in the same workflow.** The `publish` job releases on
   a push to `main` whose message contains "Release Di.Verse v1.12.0". A
   test gate should be a separate workflow that can't publish.
5. **The starter Bibles are downloaded from moving branches.**
   `db/seeds/seedBible.js` fetches KJV, ASV, YLT and BBE from the `master`
   branches of two third-party GitHub repositories, with no pinned commit
   or checksum. A change there changes CI's test data without any change in
   Di.Verse. Pinning the commits and checking SHA-256 would make the data
   reproducible. That is a small change to the seeder, not made here.
6. Small: the browser step is called "Run the seven browser suites", but
   the gate now has 12. There is no `.nvmrc`, so each workflow states its
   own Node version.

## Proposed: "Di.Verse release gate"

A **separate, test-only workflow.** It holds `contents: read` only, builds
packages only to test them, uploads only to the run's own artifacts, and has
no publish step.

**When it runs:** every pull request; pushes to `main`, `release/**`,
`integration/**` and `design/**`; and by hand.

| Job | Runner | What it proves |
|---|---|---|
| `unit` (Node 22, required) | Ubuntu 24.04 | `npm test` passes on the runtime the apps ship |
| `unit` (Node 24, 26, informational) | Ubuntu 24.04 | the runtime decision, kept current; doesn't block |
| `browser: default` | Ubuntu 24.04 | the 12-suite gate, Operator in Classic (the default) |
| `browser: lushly` | Ubuntu 24.04 | the 7 Operator suites in Lushly |
| `browser: lushly-size-125` | Ubuntu 24.04 | the same at interface size 125 %, every page checked |
| `browser: lushly-size-200` | Ubuntu 24.04 | every page falls back, each fallback asserted |
| `mac arm64` | `macos-15` (Apple silicon) | `npm test` with `node:sqlite` only (as packaged), the build, and the packaged arm64 Node running natively |
| `mac x64` | `macos-15-intel` (Intel) | the same for the packaged Intel Node |
| `windows` | `windows-2025` | `npm test` on Windows x64 |

Evidence from every browser job (`qa-output/`) is uploaded and kept for 30
days.

**What makes it reproducible:**

- `npm ci` from the committed lockfile, with Playwright pinned (1.63.0) and
  its own Chromium build installed by that version;
- one Node version, in a proposed `.nvmrc` (22, until the runtime
  decision);
- the same commands as locally, so any run can be repeated on a laptop:

  ```sh
  npm ci && npm run seed && npm test
  node scripts/run-browser-tests.js
  node scripts/run-browser-tests.js --ui=lushly
  node scripts/run-browser-tests.js --ui=lushly --size=1.25
  ```

- and, once item 5 above is done, pinned and checksummed starter Bibles.

**Making it a gate.** A workflow only reports. To make it block merges,
mark its jobs as required status checks in a branch-protection rule (or
ruleset) for `main` and `release/**`. That is a repository setting for you to
decide on. The Node 24/26 legs stay informational.

**Intel runner lifetime.** GitHub plans to deprecate the macOS 15 images,
`macos-15-intel` included, on 2 August 2027 and retire them on
29 November 2027
([actions/runner-images#15456](https://github.com/actions/runner-images/issues/15456),
dates still marked provisional). `macos-26-intel` is listed with no
retirement date announced. The Intel leg should move to it when the macOS 15
image is deprecated. That timing matches the Intel review in
`NODE_RUNTIME_DECISION.md`.

## Adopting it

1. Review `docs/engineering/ci/release-gate.proposed.yml`.
2. In one commit: move it to `.github/workflows/release-gate.yml` and add
   `.nvmrc` containing `22`.
3. Push to a `design/**` branch. The first run is the CI evidence for the
   Lushly branch.
4. Then decide on required checks for `main`.

This proposal has not run on GitHub, because adopting it is your decision.
Its Linux steps are the commands already run locally for this report. The
Mac and Windows steps are standard for those runners, but unproven until the
first run.
