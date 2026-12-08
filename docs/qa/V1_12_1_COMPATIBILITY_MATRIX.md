# Di.Verse v1.12.1 — software compatibility and release evidence

**Review date:** 8 December 2026  
**Candidate:** `integration/compatibility-v1.12.1`  
**Pull request:** [#29](https://github.com/AndreOmniBarry/Di.Verse/pull/29)  
**Release status:** **Not approved for deployment yet.** The latest fully green four-job run is [48062902641](https://github.com/AndreOmniBarry/Di.Verse/actions/runs/48062902641) on head `81f8150`. The current head is `2dffa05`; its exact-head run [48067580383](https://github.com/AndreOmniBarry/Di.Verse/actions/runs/48067580383) is validating the preceding documentation-only head `00cadf9`. Its Node/API job has passed and the Playwright job is still running. The only later commit changes the owner guide's installer artifact link. Physical Mac/browser, church microphone, Windows audio and vMix acceptance remain open.

This document separates application packaging compatibility from browser support and live-service compatibility. A package that launches is not automatically a supported production configuration.

## Compatibility matrix

| Target | Evidence available | Status / limitation |
|---|---|---|
| macOS Intel x64 app | Bundle declares macOS 11.0; CI verifies the bundled Intel Node runtime and launches the extracted supervisor on an Intel macOS runner, then probes API, Operator, Projection and Preacher routes | **Hosted smoke passed.** The 11.0 value is a technical launch/deployment target, not an endorsement of Big Sur as a maintained production OS. Actual launch on the owner's Mac remains unverified |
| macOS Apple Silicon arm64 app | arm64 Node runtime is included and its architecture is checked in the Mac package workflow | **Archive/architecture checked.** No physical Apple Silicon launch evidence |
| macOS 11 + Chrome live captions | Apple's security-release list shows Big Sur 11.7.11 as its last listed update, dated 2 February 2026. Chrome 138 was the last release supporting macOS 11; Chrome 139 removed support | **Not a supported production configuration.** The Di.Verse app may technically start, but Big Sur cannot run a current, patched Chrome for the fast live-caption path |
| macOS 13/14 + current Chrome | Chrome 151 requires macOS 13 or later. Apple's release list shows the most recent Ventura 13 update as 13.7.8 (20 August 2025) and Sonoma 14 update as 14.8.9 (6 August 2026) | **Do not infer production support from Chrome compatibility alone.** Check Apple's current security-release list for the installed OS before approving it |
| macOS 15.8.3 or newer, if supported by the exact Mac | Apple's security list includes Sequoia 15.8.3 (9 November 2026), Tahoe 26.7.3 and Golden Gate 27.2.1. Sequoia supports selected Intel Macs, including MacBook Pro 2018+, Mac mini 2018+, iMac 2019+, iMac Pro 2017 and Mac Pro 2019 | **Preferred Intel production target when the exact model is eligible.** Use the newest Apple-supported macOS that the hardware officially supports; verify the model first |
| Local Playwright on macOS 11 | The owner's 6 December log records Playwright 1.63 rejecting Chromium on macOS 11. Current Playwright system requirements list macOS 14 or later | **Do not run the browser gate on macOS 11.** Use hosted CI. This is a test-runner limitation, not an application launch result |
| Windows x64 package | CI runs the packaged Windows Node runtime and supervisor on Windows Server 2025, then probes API, Operator, Projection and Preacher routes | **Hosted smoke passed.** This is not the church desktop PC. Actual installation, OS servicing state, audio bridge and Focusrite path remain untested |\n| Windows 10 x64 desktop | Node 22 x64 supports Windows 10 technically, but Microsoft's ordinary Windows 10 support ended on 14 October 2025; security updates now require the applicable ESU programme | **Legacy/conditional.** Do not approve for production if it is not enrolled in the correct ESU programme. ESU supplies security updates only; it does not restore normal feature updates or general technical support |\n| Windows 11 x64 desktop | Node 22 x64 supports Windows x64; Microsoft continues Windows 11 servicing by version/edition lifecycle | **Preferred production target.** Confirm the exact Windows 11 edition/build is still within its servicing lifecycle, then install and validate the actual church PC and Focusrite/audio bridge |
| vMix / CEF 86 projection | Static compatibility tests check the projection files for the supported ES5 feature set | **Static check only.** A real vMix instance and physical overlay/projector path have not been exercised |
| Real microphone, Chrome captions and Groq | Browser tests use synthetic microphone/audio and mocked transcription responses | **Not physically validated.** Must test the USB/desk feed, real Chrome speech recognition, Groq calls, network and service-duration behaviour |
| Owner's 57+ translation library | Full-catalogue QA is separate and reads a disposable database copy | **Prior owner-side baseline passed on a related branch; targeted recheck on this candidate remains open** |
| Translation provenance / implicit match | Automated tests cover phrase matching and translation selection. Owner hardware checks include TLB AI implicit-match provenance | **Automated coverage present; owner scenario still needs confirmation** |

## Confirmed hosted CI evidence

[Workflow run 48062902641](https://github.com/AndreOmniBarry/Di.Verse/actions/runs/48062902641), on head `81f8150`, completed successfully on 8 December 2026. The application code and dependency fix in this build are the same as the patched code/dependency head `014e46d`; subsequent changes through `81f8150` were documentation-only.

- Node/API: **285 tests, 280 passed, 0 failed, 5 skipped**.
- Playwright: **12 of 12 browser suites passed**.
- Mac package: ZIP integrity, Intel and arm64 runtime architecture, declared macOS 11.0 technical minimum, Intel Node execution, extracted supervisor startup and API/Operator/Projection/Preacher route probes passed on an Intel hosted runner.
- Windows package: packaged Windows Node and supervisor executed on Windows Server 2025; API/Operator/Projection/Preacher route probes passed.
- Security audit: **0 total advisories** across all installed dependencies and separately across production dependencies (including optional dependencies). The CI step blocks high/critical production advisories and fails closed if the production audit cannot be read.
- [Candidate installers artifact — 142 MB](https://github.com/AndreOmniBarry/Di.Verse/actions/runs/48062902641/artifacts/16170455263).
- [Browser regression evidence](https://github.com/AndreOmniBarry/Di.Verse/actions/runs/48062902641/artifacts/16169771635).

The five skipped Node/API checks are documented:
1. Optional `better-sqlite3` backup/restore path, omitted from the CI install.
2. Owner-reported NKJV exact-phrase checks, which require the owner's installed NKJV text.
3. Full installed-edition catalogue coverage, run through `scripts/qa-full-catalogue.js`.
4. Spoken lookup across all installed translations, which requires the owner's full library.
5. Modern/NIV-style wording, because no modern edition is included in the CI seed database.

The earlier high-severity production advisory in `ws@8.21.0` was fixed by requiring `ws:^8.23.0` and locking `ws@8.23.1`. Run 480629 confirmed zero total advisories in both the all-dependency audit and the production-dependency audit.

The latest branch head is now `00ec0db`. Its [exact-head workflow run 48065811153](https://github.com/AndreOmniBarry/Di.Verse/actions/runs/48065811153) has the Node/API and Playwright jobs running. It contains only documentation clarifications after the fully green run above; recheck this run before final release sign-off.

## Browser and OS references

- Google: [Chrome 139 removes macOS 11 support; Chrome 138 is last supported](https://developer.chrome.com/release-notes/139).
- Google: [Chrome 151 removes macOS 12 support; macOS 13+ required](https://developer.chrome.com/release-notes/151).
- Google: [Current Chrome system requirements](https://support.google.com/chrome/answer/95414).
- Apple: [Security releases](https://support.apple.com/en-us/100100) — Big Sur 11.7.11 was listed on 2 February 2026; recent current releases include Sequoia 15.8.3, Tahoe 26.7.3 and Golden Gate 27.2.1.
- Apple: [macOS Sequoia compatible Macs](https://support.apple.com/en-us/120282).
- Node.js: [v22 download archive](https://nodejs.org/en/download/archive/v22) and [platform support](https://github.com/nodejs/node/blob/v22.x/BUILDING.md).\n- Microsoft: [Windows 10 end of support](https://learn.microsoft.com/en-us/lifecycle/announcements/windows-10-end-of-support), [Windows 10 ESU](https://support.microsoft.com/en-us/windows/deployment/updates-lifecycle/windows-10-support-has-ended-on-october-14-2025).
- Playwright: [current system requirements](https://playwright.dev/docs/intro).

## Prior owner-library validation (6 December 2026)

The owner's Mac log records a successful full-library run on related branch `phrase-search-v1.12.1` at commit `9c81a97`. The common ancestor with this compatibility candidate was `8413497`; the branches subsequently diverged. On a disposable copy of the owner's 57-translation database:

- Spoken QA passed for all **57 installed translations**.
- Full catalogue QA reported **57 editions checked, 0 failures**, 2,320 parser and 228 route natural-request forms, sermon guard 13/13, and lifecycle 5/5.
- Both owner-reported NKJV exact-phrase cases passed.
- The command reported `[Catalogue QA] PASSED`; the original installed database was not modified.

This is valuable owner-side baseline evidence, not exact-head acceptance. The compatibility candidate has since changed selected-edition phrase indexing, microphone lifecycle, projection safety and packaging. Re-run the targeted catalogue/spoken checks on this candidate rather than repeating the entire earlier test history.

## Required physical acceptance before release

1. Record the Mac model identifier, macOS version and Chrome version. Determine whether the exact Mac is eligible for Sequoia 15.8.3 or another currently Apple-supported release. Do not infer this from the 1.4 GHz processor description alone.
2. Install the candidate without replacing the existing working app or touching its data. Confirm version, data/library counts and startup.
3. Re-run `scripts/qa-full-catalogue.js` against a read-only copy of the owner's 57+ edition database; verify the manifest and NKJV phrase cases. Do not upload the Bible database or verse text.
4. Test the real speech path: Chrome microphone permission, USB interface/desk feed, first short scripture after Start, configured follow-on Groq batching, Stop during startup, repeated Stop/Start, translation switching/ranges and TLB AI-match provenance.
5. Test real vMix at the intended output resolution, projector/monitor, screen sleep/recovery and a 60–90 minute rehearsal. Record timings/outcomes only, not recordings or sermon transcripts.
6. On Windows, record the church PC's edition/build and update/ESU status. Prefer a currently serviced Windows 11 release; only treat Windows 10 as conditionally acceptable when the applicable ESU programme is active. Install and validate the actual church PC, Focusrite/audio bridge, network pairing and real projection output.
7. Re-run and inspect all CI checks on the final PR head.

## Release decision

The hosted package and regression gates—including the patched dependency audit—are strong enough to move into final owner/hardware acceptance, but **they do not close release acceptance**. Big Sur 11 cannot provide a current Chrome live-caption path, and the technical macOS 11 package minimum is not a production-support claim. The live operator should use an Apple-supported macOS version that the exact Mac model can run, with current Chrome. Resolve this explicitly in the deployment plan.

Groq remains the primary AI provider. No provider replacement or new paid recurring dependency is part of this candidate.
