# Di.Verse v1.12.1 — software compatibility and release evidence

**Review date:** 8 December 2026  
**Candidate:** `integration/compatibility-v1.12.1`  
**Pull request:** [#29](https://github.com/AndreOmniBarry/Di.Verse/pull/29)  
**Release status:** **Not approved for deployment yet.** The patched code/dependency head `014e46d` and subsequent documentation head `1307db7` both passed all four hosted CI jobs, including zero high/critical npm audit findings. The current latest head `7d89fbc` changes only owner-validation documentation; its exact-head CI run `48061911307` is in progress. Owner-side 57-edition QA passed on a closely related earlier v1.12.1 branch; repeat the targeted check on this exact final candidate. Physical Mac/browser, church microphone, Windows audio and vMix acceptance remain open.

This document separates application packaging compatibility from browser support and live-service compatibility. A package that launches is not automatically a supported live-caption setup.

## Compatibility matrix

| Target | Evidence available | Status / limitation |
|---|---|---|
| macOS Intel x64 app | Bundle metadata declares macOS 11.0; CI on an Intel macOS runner executes the packaged x64 Node runtime, checks its Mach-O minimum OS, boots the extracted supervisor and probes API, Operator, Projection and Preacher routes | **Hosted smoke passed.** Actual launch on the owner's Mac and macOS 11 has not been evidenced |
| macOS Apple Silicon arm64 app | arm64 Node runtime is included in the Mac package and its architecture is checked in CI | **Archive/architecture checked.** No physical Apple Silicon launch evidence |
| macOS 11 + Chrome live captions | Chrome 138 was the last release supporting macOS 11. Chrome 139 removed macOS 11 support; Chrome 138 continues to work but no longer receives updates | **Legacy / not fully supported.** The app may launch, but a current, security-maintained Chrome live-caption environment is unavailable on macOS 11 |
| macOS 13+ + current Chrome | Google's current Chrome system requirements list macOS 13 or later; Chrome 151 removed macOS 12 support | **Required target for current Chrome live captions.** Must be physically verified on the chosen Mac and Chrome version |
| Local Playwright on macOS 11 | Owner's 6 December log shows Playwright 1.63 could not install Chromium on macOS 11. Current Playwright system requirements list macOS 14 or later | **Do not run this browser gate on macOS 11.** Use hosted CI. This is a test-runner limitation, not an application launch result |
| Windows x64 package | Windows CI executes the packaged Node runtime and packaged supervisor, then probes API, Operator, Projection and Preacher routes | **Hosted smoke passed.** Actual church Windows installation and audio bridge/Focusrite path remain untested |
| vMix / CEF 86 projection | Static compatibility tests check projection files for the supported ES5 feature set | **Static check only.** A real vMix instance and physical overlay/projector path have not been exercised |
| Real microphone, Chrome captions and Groq | Browser tests use synthetic microphone/audio and mocked transcription responses | **Not physically validated.** Must test the USB/desk feed, real Chrome speech recognition, Groq calls, network and service-duration behaviour |
| Owner's 57+ translation library | Full-catalogue QA is intentionally separate and reads a disposable database copy | **Not yet validated on the owner's current library** |
| Translation provenance / implicit match | Automated tests cover phrase matching and translation selection. Owner hardware checks include TLB AI implicit-match provenance | **Automated coverage present; owner scenario still needs confirmation** |

## Confirmed hosted CI evidence

[Workflow run 48059056247](https://github.com/AndreOmniBarry/Di.Verse/actions/runs/48059056247), on code/dependency head `014e46d` plus documentation head `1307db7`, completed successfully on 8 December 2026. This includes the `ws` security fix and the blocking production-dependency audit gate.

- Node/API: **285 tests, 280 passed, 0 failed, 5 skipped**.
- Playwright: **12 of 12 browser suites passed**.
- Mac package: ZIP integrity, Intel and arm64 runtime architecture, declared macOS 11.0 minimum, Intel Node execution, extracted supervisor startup and API/Operator/Projection/Preacher route probes passed on an Intel hosted runner.
- Windows package: packaged Windows Node and supervisor executed on Windows Server 2025; API/Operator/Projection/Preacher route probes passed.
- Security audit: **0 high / 0 critical / 0 total advisories** across all installed dependencies and separately across production dependencies (including optional dependencies). The CI step fails if a high/critical production advisory appears or the production audit cannot be read.
- [Candidate installers artifact — 142 MB](https://github.com/AndreOmniBarry/Di.Verse/actions/runs/48059056247/artifacts/16167283148).
- [Browser evidence artifact](https://github.com/AndreOmniBarry/Di.Verse/actions/runs/48059056247/artifacts/16168276369).

The five skipped Node/API tests are known:
1. better-sqlite3 backup/restore — the optional native dependency is omitted from CI's `npm ci --omit=optional` install;
2. owner-reported exact NKJV phrase checks — require the owner's installed NKJV text;
3. full installed-edition catalogue coverage — run via `scripts/qa-full-catalogue.js`;
4. spoken recognition across all installed editions — requires the owner's full library;
5. modern/NIV-style wording — no modern translation is present in the six-edition CI seed library.

The earlier high-severity production advisory in `ws@8.21.0` was fixed by requiring `ws:^8.23.0` and locking `ws@8.23.1`. The blocking CI gate confirmed **zero total advisories** in both the all-dependency audit and the production-dependency audit on run `48059056247`.

## Browser and OS support references

- Google: [Chrome 139 removes macOS 11 support; Chrome 138 is last supported](https://developer.chrome.com/release-notes/139).
- Google: [Chrome 151 removes macOS 12 support; macOS 13+ required](https://developer.chrome.com/release-notes/151).
- Google: [Current Chrome system requirements](https://support.google.com/chrome/answer/95414).
- Playwright: [Current system requirements — macOS 14 or later](https://playwright.dev/docs/intro).

## Prior owner-library validation (6 December 2026)

The owner's Mac log records a successful full-library run on the related branch `phrase-search-v1.12.1` at commit `9c81a97` (the common ancestor with this compatibility branch was `8413497`; the branches subsequently diverged). On a disposable copy of the owner's 57-translation database:

- Spoken QA passed for all **57 installed translations**.
- Full catalogue QA reported **57 editions checked, 0 failures**, 2,320 parser and 228 route natural-request forms, sermon guard 13/13, and lifecycle 5/5.
- The two owner-reported NKJV exact-phrase cases passed.
- The log recorded `[Catalogue QA] PASSED`; the original installed database was not modified.

This is valuable owner-side baseline evidence, not an exact-head acceptance result: the compatibility candidate has since changed selected-edition phrase indexing, microphone lifecycle, projection safety and packaging. Re-run the targeted catalogue/spoken checks on the final candidate rather than repeating the entire earlier test history.

## Required physical acceptance before release

1. Record the Mac model identifier, macOS version and Chrome version. Determine whether the actual Mac can run macOS 13 or later. Do not infer this from the 1.4 GHz processor description alone.
2. Install the candidate without replacing the existing working app or touching its data. Confirm version, data/library counts and startup.
3. Run `scripts/qa-full-catalogue.js` against a read-only copy of the owner's 57+ edition database; verify the manifest and owner-reported NKJV phrase cases. Do not upload the Bible database or verse text.
4. Test the full real speech path: Chrome microphone permission, USB interface/desk feed, first short scripture after Start, configured follow-on Groq batching, Stop during startup, repeated Stop/Start, translation switching/ranges and TLB AI-match provenance.
5. Test real vMix at the intended output resolution, projector/monitor, screen sleep/recovery, and a 60–90 minute rehearsal. Record timings/outcomes only, not recordings or sermon transcripts.
6. On Windows, install and validate the actual church PC, Focusrite/audio bridge, network pairing and real projection output.
7. Re-run the full-catalogue and spoken-edition checks on the final candidate against the owner's 57-edition library.
8. Re-run and inspect all CI checks on the final PR head.

## Release decision

The hosted package and regression gates—including the patched dependency audit—are strong enough to move into final owner/hardware acceptance, but **they do not close release acceptance**. The most important compatibility decision is the macOS 11 browser limitation: if the church Mac cannot run macOS 13+, it cannot provide an up-to-date Chrome live-caption environment. This must be explicitly resolved in the deployment plan rather than hidden behind the app's macOS 11 package minimum.

Groq remains the primary AI provider. No provider replacement or new paid recurring dependency is part of this candidate.
