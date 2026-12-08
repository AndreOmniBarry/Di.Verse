# Di.Verse 1.12.1 integration candidate — owner validation on Mac

These checks are for the candidate in [PR #29](https://github.com/AndreOmniBarry/Di.Verse/pull/29). They are deliberately separate from the automated hosted CI. CI can validate the Intel package on an Intel runner; it cannot replace installation and live microphone/projection tests on the church Mac.

The full-catalogue script copies the selected Bible database into a disposable QA folder. It does not write to the source database. Do not upload the Bible database, translation text, audio, or sermon transcripts.

## 1. Identify the actual Mac and get the candidate

Run these commands in Terminal. They report the hardware model identifier and OS; they do not print the serial number.

```bash
sw_vers
uname -m
system_profiler SPHardwareDataType | awk -F': ' '/Model Name|Model Identifier|Processor Name|Processor Speed|Memory/ {print $1 ": " $2}'
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"; [ ! -x "$CHROME" ] || "$CHROME" --version
```

The 1.4 GHz dual-core Intel Core i5 alone does not prove the model. Apple used that processor in at least two 2014 systems: the Early 2014 MacBook Air (`MacBookAir6,1` / `MacBookAir6,2`) and the Late 2014 Mac mini (`Macmini7,1`). Read the `Model Identifier` above; do not assume it is a laptop. If it is the 2014 Air, its newest compatible macOS is Big Sur 11; if it is the Late 2014 Mac mini, it can run Monterey 12. Chrome 151 no longer supports Monterey 12, while macOS 11 lost current Chrome support earlier. Neither model can provide a current Chrome live-caption environment. The production live-caption role should therefore move to a newer Mac that can run a currently supported macOS and current Chrome. References: [Apple's Late 2014 Mac mini specs](https://support.apple.com/en-us/103253), [Early 2014 MacBook Air specs](https://everymac.com/systems/apple/macbook-air/specs/macbook-air-core-i5-1.4-11-early-2014-specs.html), [Apple's Sequoia compatibility list](https://support.apple.com/en-us/120282), [Chrome 151 release notes](https://developer.chrome.com/release-notes/151).

**Important: the app's macOS package minimum is not its supported production OS floor.** Chrome 138 was the last version supporting macOS 11; Chrome 139 removed Big Sur. Chrome 151 requires macOS 13 or later ([Chrome 139](https://developer.chrome.com/release-notes/139), [Chrome 151](https://developer.chrome.com/release-notes/151)). But Apple’s current security list is stricter: as of 8 December 2026, it lists Sequoia 15.8.3, Tahoe 26.7.3 and Golden Gate 27.2.1 as current macOS security releases; Big Sur 11.7.11's last listed update was 2 February 2026 ([Apple security releases](https://support.apple.com/en-us/100100)). The most recent listed Ventura 13 security update is 13.7.7 (29 July 2025); Sonoma 14.8.9 was listed on 6 August 2026. Verify the installed OS against Apple's current list rather than relying on Chrome's minimum alone.

The bundled Node 22 x64 runtime has a technical macOS 11 deployment target, and CI confirms that it starts on an Intel macOS runner. That does not make Big Sur a maintained production OS: Apple's security-release list shows macOS Big Sur 11.7.11 as its last listed update on 2 February 2026 ([Apple security releases](https://support.apple.com/en-us/100100)). Chrome 138 was the last Chrome supporting macOS 11; Chrome 139 removed Big Sur support. A current, patched Chrome live-caption path is therefore unavailable on Big Sur. Do not mark that machine as fully compatible for live service.

Before approving a Mac for production, check its exact model identifier against Apple's current compatibility list. On Intel, Sequoia 15 is available only for selected models (including MacBook Pro 2018+, Mac mini 2018+, iMac 2019+, iMac Pro 2017 and Mac Pro 2019); see [Apple's Sequoia compatibility list](https://support.apple.com/en-us/120282). Use the newest Apple-supported OS the machine can run. If the machine cannot run an Apple-supported OS with current Chrome, plan a different supported operator Mac; do not treat Whisper-only mode as a security workaround. Do not attempt an OS upgrade immediately before a service.

From your Di.Verse project folder:

```bash
cd ~/Projects/Di.Verse-rewritten
git fetch origin
git switch integration/compatibility-v1.12.1
git pull --ff-only
npm ci
```

Check that the candidate reports version 1.12.1:

```bash
node -p "require('./package.json').version"
```

## 2. Run host-side tests and use CI for Playwright

Run the Node and API regression suite on the Mac:

```bash
npm test
```

Record pass/fail/skipped totals. The full-catalogue and installed-edition checks are covered separately in step 3.

**Do not try to install Playwright Chromium on macOS 11.** The pinned Playwright browser tooling rejects macOS 11; Playwright's current documented system requirements list macOS 14 or later. This is a limitation of the test runner, not the Di.Verse application. The Di.Verse Mac package has a technical macOS 11.0 deployment target, and CI validates the bundled Intel runtime on an Intel macOS runner. That is a packaging compatibility result, not a supported-OS endorsement; use an Apple-supported macOS for production.

Run the Playwright browser regression gate in GitHub Actions instead. For this candidate, [PR #29's patched December 8 workflow run](https://github.com/AndreOmniBarry/Di.Verse/actions/runs/48085086022) passed all 12 browser suites. Its Node/API suite passed 286 of 291 tests with five documented skips, and the npm security audit reported zero total advisories across all dependencies and production dependencies. That hosted gate uses simulated microphone input; it does not replace the real microphone, Chrome captions, Groq, USB interface, church network or vMix checks in step 4 and the hardware test plan.

Do not use your live app's working directory as the test database.

## 3. Reconfirm the 57+ translation library on this candidate

**Previous owner-side result (6 December):** a related v1.12.1 branch (`phrase-search-v1.12.1`, commit `9c81a97`) already passed spoken QA for all 57 translations and full catalogue QA for 57 editions with zero failures, including the two NKJV exact-phrase cases. That run used a read-only copy of the installed database. The current compatibility branch has since diverged from that commit, so this step is a targeted recheck of the changed candidate—not a request to repeat the earlier work from scratch.

Use the library that currently holds the 57+ translations.

If it is the installed app's library:

```bash
node scripts/qa-full-catalogue.js --source "$HOME/Library/Application Support/Di.Verse/db/bible.db"
```

If it is the importer folder's library:

```bash
node scripts/qa-full-catalogue.js --source "$HOME/Projects/Di.Verse-importer/db/bible.db"
```

The command ends with `[Catalogue QA] PASSED` or `FAILED`. Then inspect:

```bash
open qa-output/translation-manifest.md
open qa-output/voice-test-list.csv
```

The manifest reports coverage, counts and status, not verse text. The voice-test CSV is a checklist for actual spoken edition requests. If the source database changes during the copy, stop Di.Verse and rerun the command.

## 4. Install and exercise the actual Intel Mac package

Download the Mac zip from the [**Di.Verse candidate installers** artifact on the patched CI run](https://github.com/AndreOmniBarry/Di.Verse/actions/runs/48062902641/artifacts/16170455263). Extract it, follow `READ ME FIRST.txt`, and launch the app. Keep the current working installation and its database untouched until the candidate has passed.

Record:
- Does the app open on this exact Mac/macOS version?
- Does the first microphone start reach Listening promptly?
- Does a short first scripture phrase reach the queue without waiting for a long batch?
- Do subsequent references continue to be recognised without repeated slow requests?
- Does Stop release the microphone, and can Start work again repeatedly?
- Does manual lookup, the selected-edition phrase search, and projection work?

The full live hardware sequence is in `docs/qa/HARDWARE_VALIDATION_MAC_USB_AUDIO.md`.

## 5. Translation behaviour that must be checked

Test a local installed edition switch (for example KJV to ASV, if ASV is installed), including a verse range. Then repeat with the editions actually available in your library.

Also repeat the TLB scenario that previously showed a successful AI implicit match. Record whether the intended reference is found and whether the UI accurately identifies the result as AI-assisted. Do not treat an AI-reconstructed wording as proof that the complete verbatim published TLB text is installed.

If NKJV is installed locally, run the two owner-reported exact-phrase cases through the full-catalogue QA. The automated test may run those cases; that does not imply you personally selected or manually tested NKJV.

## 6. Record results

Record only:
- Mac model identifier and macOS version;
- Chrome version;
- candidate version and commit;
- device/interface names;
- Pass, Fail, Degraded or Not tested;
- timings from `DiVerseLatencyReport()`.

Do not record or send audio, sermon transcripts, Bible verse text, API keys, or the Bible database.

For the wider church room test, also follow `docs/qa/VOICE_AND_HARDWARE_TEST_PLAN_V1_12.md` and `docs/qa/V1_12_CHURCH_ROOM_TEST.md`. A headless browser result is not a substitute for the real USB interface, Chrome speech recognition, vMix and projection chain.
