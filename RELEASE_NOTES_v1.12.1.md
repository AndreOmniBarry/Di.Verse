# Di.Verse v1.12.1 — Release Notes

**Status:** release candidate. This note file is prepared for the versioned release workflow; it does not mean v1.12.1 has been published.

## Highlights

### More reliable live listening
- Listening startup no longer waits on the transcription-settings request before accepting the first useful speech.
- The first useful Groq utterance can be submitted after a short local speech minimum; subsequent utterances return to the configured provider batching.
- Microphone permission wait is excluded from the settings timeout.
- Stop cancels pending setup and active capture cleanly, including when permission or settings are still pending.
- Worklet and microphone lifecycle paths have expanded regression coverage.

### Safer scripture and translation handling
- Exact contiguous phrase search in the selected installed translation is prioritised over KJV/fuzzy candidates.
- Verse ranges are preserved through selected-edition phrase search.
- AI-cached wording is not presented as exact local licensed translation text.
- Late translation responses cannot replace a passage after the edition selection, reference or screen generation has moved on.
- Phrase indexes are invalidated after translation import/removal and database restore.
- Existing scripture arbitration and screen-freshness safeguards remain covered by the browser regression suites.

### vMix and projection compatibility
- Projection markup and background code remain constrained to the Chrome/CEF 86-era feature set used by the target vMix environment.
- The vMix compatibility test now checks both known legacy CSS/JavaScript breakages and additional newer APIs/CSS features that must not be introduced into the projection page.
- This is a static compatibility guard and does not replace a physical vMix/projector rehearsal.

### Security and packaging
- The direct production dependency `ws` is constrained to `^8.23.0` and locked at `8.23.1`, addressing the high-severity advisory previously reported for `8.21.0`.
- The stable release workflow now audits all dependencies and production dependencies, blocking a release on high/critical production advisories or an unreadable production audit.
- Mac installers bundle Intel x64 and Apple Silicon arm64 Node runtimes; Windows installer bundles x64.
- Package validation checks archive integrity and starts the packaged Intel Mac and Windows applications to probe API, Operator, Projection and Preacher routes.
- Release publishing is tag-driven and verifies that the tag version matches `package.json` and the matching release-notes file exists.

## Hosted validation evidence

The latest fully green four-job stable-release CI build is [workflow run 48085086022](https://github.com/AndreOmniBarry/Di.Verse/actions/runs/48085086022):

- Node/API: 291 tests, 286 passed, 0 failed, 5 documented skips.
- Playwright: 12 of 12 browser suites passed.
- npm audit: zero total advisories across all dependencies and production dependencies.
- Mac Intel/Apple Silicon package checks passed; packaged Intel supervisor smoke test passed.
- Windows x64 package checks passed; packaged Windows supervisor smoke test passed.
- [Candidate installers (~142 MB)](https://github.com/AndreOmniBarry/Di.Verse/actions/runs/48085086022/artifacts/16178554605).
- [Browser evidence (~4.1 MB)](https://github.com/AndreOmniBarry/Di.Verse/actions/runs/48085086022/artifacts/16179632091).

The browser evidence confirms the second-listen exactly-once case, 20/20 projection pushes, spoken Ephesians 2:8 end-to-end push/render/ack, and prolonged synthetic listening without a mic leak.

The vMix guard now scans the inline projection script, backgrounds.js and scripture-text.js for selected post-Chrome-86 APIs/CSS. The stable workflow also uses the preinstalled Ubuntu SQLite CLI and cancels superseded runs. The latest CI-only head run 48090609198 has passed Node/API and dependency-security checks; its browser suite is the final outstanding hosted check.

## Compatibility notes

- The Mac app bundle and bundled Intel Node runtime have a technical macOS 11.0 deployment target. This is a packaging/launch target, not a recommendation to use Big Sur as a maintained production OS.
- Chrome 138 was the last Chrome version supporting macOS 11; Chrome 139 removed Big Sur support. A Mac on macOS 11 cannot provide the current Chrome live-caption path.
- Production live captions should run on a Mac with an Apple-supported macOS version that the exact model can run, using current Chrome. Confirm the model identifier before choosing a hardware or OS upgrade.
- The local Playwright Chromium install is not supported on the owner's macOS 11 system; run the browser regression gate in hosted CI instead.
- Windows package smoke tests do not validate the church PC's Focusrite/audio bridge, live network or physical output.
- The vMix compatibility test is static. Real vMix CEF 86, projector and broadcast output still require physical validation.

## Owner-side translation validation

On 6 December, a related v1.12.1 work branch passed spoken-edition QA for 57 translations and catalogue QA for 57 editions with zero failures, including the two owner-reported NKJV exact-phrase cases. That is valuable baseline evidence, but the branch diverged from this compatibility candidate; targeted validation against the final release candidate remains required.

## Before production deployment

1. Confirm the exact operator Mac model, macOS version and Chrome version.
2. Re-run the catalogue and spoken-edition checks against a read-only copy of the owner's 57+ edition database on the final release candidate.
3. Validate real Chrome captions, USB/mixer audio, Groq transcription, startup/Stop/Start behaviour, translation switching and a 60–90 minute rehearsal.
4. Validate the actual Windows Focusrite/audio bridge and church vMix/projector/broadcast chain.
5. Confirm all stable release workflow jobs pass on the exact tag commit.

Groq remains the primary AI provider. No provider replacement or new paid recurring dependency is introduced by this release candidate.
