# Di.Verse v1.12.1 — software compatibility and release evidence

**Review date:** 8 December 2026  
**Candidate:** `integration/compatibility-v1.12.1`  
**Pull request:** [#29](https://github.com/AndreOmniBarry/Di.Verse/pull/29)  
**Release status:** **Not approved for production deployment yet.** The latest fully green four-job stable release workflow is [48085086022](https://github.com/AndreOmniBarry/Di.Verse/actions/runs/48085086022), on application/test head `e06dedb`. The current branch head is `04264fa4`; [exact-head run 48090609198](https://github.com/AndreOmniBarry/Di.Verse/actions/runs/48090609198) has passed Node/API and dependency-security checks, and its browser regression job is still running. The only changes since the four-job green code build are CI housekeeping (using preinstalled SQLite and cancelling superseded runs). Actual operator-machine, church microphone, Windows audio and vMix acceptance remain open.

This document separates application package/launch compatibility from supported operating-system, browser and physical live-service compatibility. A package that launches is not automatically a supported production configuration.

## Compatibility matrix

| Target | Evidence available | Status / limitation |
|---|---|---|
| macOS Intel x64 app | Bundle declares macOS 11.0; CI verifies the bundled Intel Node runtime, its Mach-O minimum OS, extracted supervisor startup and API/Operator/Projection/Preacher routes on an Intel macOS runner | **Hosted smoke passed.** The 11.0 value is a technical package/launch target, not a recommendation to run Big Sur as a maintained production OS. The owner's exact Mac launch remains unverified |
| macOS Apple Silicon arm64 app | arm64 Node runtime is included and architecture checked in the Mac package workflow | **Archive/architecture checked.** No physical Apple Silicon launch evidence |
| macOS 11 + current Chrome | Apple lists Big Sur 11.7.11 as its last listed update (2 February 2026). Chrome 138 was the last Chrome release supporting macOS 11; Chrome 139 removed support | **Not a supported production configuration.** The app may technically start, but Big Sur cannot run a current, patched Chrome for fast live captions |
| macOS 13/14 + current Chrome | Chrome 151 requires macOS 13 or later. Apple release history lists Ventura and Sonoma updates, but Chrome's minimum alone does not prove the OS is still in Apple's supported security window | **Verify against Apple's current security-release list.** Do not approve based only on browser installation |
| macOS 15+ or newer, where supported by the exact Mac | Apple's security list includes Sequoia 15.8.3, Tahoe 26.7.3 and Golden Gate 27.2.1. Sequoia supports selected Intel Macs, including MacBook Pro 2018+, Mac mini 2018+, iMac 2019+, iMac Pro 2017 and Mac Pro 2019 | **Preferred production target when the hardware is eligible.** Use the newest Apple-supported version the exact Mac can run; verify its model identifier first |
| Local Playwright on macOS 11 | The owner's 6 December log records Playwright 1.63 rejecting Chromium on macOS 11. Current Playwright system requirements list macOS 14 or later | **Do not install Playwright Chromium on the owner's macOS 11 host.** Run browser regression in hosted CI. This is a test-runner limitation, not an application launch result |
| Windows x64 package | CI runs the packaged Windows Node runtime and supervisor on Windows Server 2025 and probes API, Operator, Projection and Preacher routes | **Hosted smoke passed.** This is not the church desktop PC. Actual installation, OS servicing state, audio bridge and Focusrite path remain untested |
| Windows 10 x64 desktop | Microsoft's ordinary Windows 10 support ended on 14 October 2025; ongoing security updates now require the applicable ESU programme | **Legacy/conditional.** Do not approve for production without active applicable ESU; ESU provides security updates only |
| Windows 11 x64 desktop | Windows x64 package is technically supported; Microsoft services Windows 11 by edition/version lifecycle | **Preferred production target.** Confirm the installed edition/build is within its servicing lifecycle, then validate the actual church PC and Focusrite/audio bridge |
| vMix / CEF 86 projection | Static guard covers inline projection script, `backgrounds.js`, `scripture-text.js`, known old-browser CSS/JS hazards and selected newer APIs/CSS features | **Static compatibility guard passed.** A real vMix instance and physical overlay/projector/broadcast path remain untested |
| Real microphone, Chrome captions and Groq | Browser tests use synthetic microphone/audio and mocked transcription responses | **Not physically validated.** Must test the USB/desk feed, real Chrome speech recognition, Groq calls, network and service-duration behaviour |
| Owner's 57+ translation library | Earlier owner QA on a related v1.12.1 branch used a disposable database copy | **Prior owner baseline passed; targeted recheck on this candidate remains open** |
| Translation provenance / implicit match | Automated tests cover phrase matching and translation selection; owner acceptance includes TLB AI implicit-match provenance | **Automated coverage present; owner scenario still needs confirmation** |

## Latest fully green hosted CI evidence

[Workflow run 48085086022](https://github.com/AndreOmniBarry/Di.Verse/actions/runs/48085086022), on application/test head `e06dedb`, completed all four stable release jobs successfully on 8 December 2026:

- Node/API: **291 tests, 286 passed, 0 failed, 5 documented skips**.
- Security audit: **0 total advisories** across all installed dependencies and **0 total advisories** across production dependencies (including optional dependencies).
- Playwright: **12 of 12 browser suites passed**.
- Mac Intel/Apple Silicon and Windows x64 installers built and inspected successfully.
- Packaged Intel Mac supervisor started and served API, Operator, Projection and Preacher routes.
- Packaged Windows supervisor ran on Windows Server 2025 and served the same route set.
- Release publish job correctly skipped because the PR run was not a version-tag push.

Artifacts:
- [Mac + Windows candidate installers (~142 MB)](https://github.com/AndreOmniBarry/Di.Verse/actions/runs/48085086022/artifacts/16178554605)
- [Browser regression evidence (~4.1 MB)](https://github.com/AndreOmniBarry/Di.Verse/actions/runs/48085086022/artifacts/16179632091)

The browser evidence was downloaded and inspected. In the mic-lifecycle suite:
- Cold start reached Listening in **51 ms** in the synthetic harness.
- 12 Stop/Start cycles had **15.4 ms median / 16.8 ms p95** start time.
- Caption-final-to-queue was **54 ms** in the measured sample.
- All **20/20** manual projection pushes rendered (p95 **6 ms**).
- 20/20 trace IDs were acknowledged by the projection (push-to-paint p95 **43 ms**).
- Two listen-again signals submitted the unclear sentence **exactly once**.
- The spoken Ephesians 2:8 reference produced one push, appeared in the projection, and received a matching screen acknowledgement.
- Prolonged synthetic listening completed with no microphone leak and no page errors.

These are hosted synthetic-browser measurements. They are not physical CoreAudio, real Chrome speech-caption, Groq network or vMix latency claims.

## Current exact-head recheck

[Run 48090609198](https://github.com/AndreOmniBarry/Di.Verse/actions/runs/48090609198) is validating CI-only head `04264fa4`:

- Node/API: **291 tests, 286 passed, 0 failed, 5 documented skips**.
- Full dependency audit: **0 total advisories**.
- Production dependency audit: **0 total advisories**.
- Preinstalled SQLite CLI check, dependency installation and seed step passed.
- Browser regression is still running; installer/Windows jobs are downstream of the browser pass.

This head changes CI setup only (uses the Ubuntu hosted runner's preinstalled SQLite CLI and avoids duplicate automatic microphone workflow runs); application code and the event-based mic/projection tests are unchanged from the fully green build above.

## Security fix

The earlier high-severity production advisory in `ws@8.21.0` was fixed by requiring `ws:^8.23.0` and locking `ws@8.23.1`. Both the full and production dependency audits returned zero total advisories, and the stable release workflow fails closed on high/critical production advisories or an unreadable production audit.

## Browser and OS references

- Google: [Chrome 139 removes macOS 11 support; Chrome 138 is last supported](https://developer.chrome.com/release-notes/139).
- Google: [Chrome 151 removes macOS 12 support; macOS 13+ required](https://developer.chrome.com/release-notes/151).
- Google: [Current Chrome system requirements](https://support.google.com/chrome/answer/95414).
- Apple: [Security releases](https://support.apple.com/en-us/100100).
- Apple: [macOS Sequoia compatible Macs](https://support.apple.com/en-us/120282).
- Playwright: [Current system requirements](https://playwright.dev/docs/intro).
- Microsoft: [Windows 10 end of support](https://learn.microsoft.com/en-us/lifecycle/announcements/windows-10-end-of-support) and [Windows 10 ESU guidance](https://support.microsoft.com/en-us/windows/deployment/updates-lifecycle/windows-10-support-has-ended-on-october-14-2025).

## Prior owner-library validation (6 December 2026)

The owner's Mac log records a successful full-library run on related branch `phrase-search-v1.12.1` at commit `9c81a97`. The common ancestor with this compatibility candidate was `8413497`; the branches subsequently diverged. On a disposable copy of the owner's 57-translation database:

- Spoken QA passed for all **57 installed translations**.
- Full catalogue QA reported **57 editions checked, 0 failures**, 2,320 parser and 228 route natural-request forms, sermon guard 13/13, lifecycle 5/5.
- Both owner-reported NKJV exact-phrase cases passed.
- The command reported `[Catalogue QA] PASSED`; the original installed database was not modified.

This is useful owner-side baseline evidence, not exact-head acceptance. Re-run the targeted catalogue/spoken checks on the final candidate; do not repeat the entire earlier work unnecessarily.

## Required physical acceptance before release

1. Record the Mac model identifier, macOS version and Chrome version. Determine whether that exact Mac can run an Apple-supported current macOS. Do not infer from the 1.4 GHz processor description alone.
2. Install the candidate without replacing the existing working app or touching its data. Confirm version, library counts, startup and Operator/Projection behaviour.
3. Re-run `scripts/qa-full-catalogue.js` against a read-only copy of the owner's 57+ edition database; verify manifest and NKJV cases. Do not upload Bible data or verse text.
4. Test real Chrome microphone permission, USB interface/desk feed, first short scripture after Start, Groq follow-on batching, Stop during startup, repeated Stop/Start, translation/ranges and TLB AI-match provenance.
5. Test real vMix at the intended output resolution, projector/monitor, sleep/recovery and a 60–90 minute rehearsal. Record timings/outcomes only, not audio or sermon transcripts.
6. On Windows, record the church PC's edition/build and Windows 10 ESU status if applicable; validate the actual PC, Focusrite/audio bridge, network pairing and real output.
7. Confirm all stable release jobs pass on the exact final tag commit before publication.

## Release decision

The hosted application, security, browser and package gates are strong enough to proceed to final owner/hardware acceptance, but **production release is not approved yet**. Big Sur 11 cannot provide a current Chrome live-caption path; the technical macOS 11 package minimum is not a production-support claim. Use an Apple-supported OS that the exact Mac model can run, with current Chrome. Verify the Windows desktop servicing state too.

Groq remains the primary AI provider. No provider replacement or new paid recurring dependency is part of this candidate.
