# Lushly: final validation and acceptance report

Branch `design/lushly-validation`, built on `design/lushly-migration` (36c7412).
Nothing is merged, installed or published. Classic remains the Operator's
default. `integration/v1.12.1-rc` (691d653) and `design/lushly-migration`
(36c7412) are unchanged.

## Summary

| Area | Result |
|---|---|
| 1. Workstation measurement | **Pending, needs the church workstation.** The kit is ready: `scripts/rehearsal.js`, `scripts/measure-operator-ui.js` and the step-by-step guide `WORKSTATION_REHEARSAL.md`. The reference figures below come from the cloud test machine. |
| 2. Operational rehearsal | **Passed in automation**, in both interfaces. All Operator browser suites pass with the Operator in Lushly. A new listening-safety test passes all of its checks. The hands-on rehearsal with the real microphone and screens is part of the workstation checklist. |
| 3. Display validation | **Passed:** 416 of 416 checks (including the degraded-viewport notice), on 10 display set-ups × 7 real pages, plus 10 interface-size set-ups. Two text-size issues were found and fixed. The 4K readability issue is resolved by the new Interface size control (§3a). Screenshots are in `screenshots/displays/`. |
| 4. Outstanding polish | **Verified, not applied.** Every About fact is checked against the code or a primary source (`ABOUT_PROPOSAL.md`); three items need your confirmation. The component names stay pending. |
| 5. Release protection | **Held.** Classic is the default; nothing is merged or installed. |

## 1. Workstation measurement

The church workstation is not connected to this environment, so I could not
take the measurements on it. They are **not** reported here as done. To take
them:

```sh
node scripts/measure-operator-ui.js --chrome --runs=5 --out=workstation-1920.json
```

That is the requested command. It now works from a fresh checkout:

- When the checkout has no `db/bible.db`, it takes a read-only snapshot of the
  installed data folder.
- It compares the installed files before and after the run, and prints
  "installed files unchanged".
- Both interfaces run in the same browser, with the same data and window size,
  and the order alternates on each run.

The full procedure is in `WORKSTATION_REHEARSAL.md`, sections 1–2.

Reference figures from the cloud test machine (4-core Xeon 2.1 GHz,
Chromium 157, 1920×1080, median of 5):

| Measure | Classic | Lushly | Classic, CPU ×4 | Lushly, CPU ×4 |
|---|---:|---:|---:|---:|
| Opening the Operator (load) | 55 ms | 109 ms | 244 ms | 335 ms |
| Verse step, median, until painted | 44.8 ms | 44.9 ms | 58.6 ms | 58.5 ms |
| Rendering per verse step | 0.44 ms | 0.76 ms | 1.82 ms | 3.53 ms |
| Switching all 7 sections | 28 ms | 34 ms | 92 ms | 117 ms |
| Long frames (over 50 ms) | 0 | 0 | 0 | 0 |
| Idle work | 0.11 ms/s | 0.13 ms/s | | |
| Running animations at rest, blur | 0 | 0 | 0 | 0 |
| Memory | 3.8 MB | 3.8 MB | | |

A check run today with the new snapshot path gave the same picture:

| Measure | Classic | Lushly |
|---|---:|---:|
| Load | 53.5 ms | 97.5 ms |
| Verse step | 44.8 ms | 44.6 ms |
| Long frames | 0 | 0 |

**Reading:**

- Verse pushing and stepping cost the same in both interfaces.
- Lushly's extra cost is paid once, when the Operator opens: about 45–90 ms,
  for two more stylesheets.
- The CPU ×4 column stands in for a slower laptop. The workstation figures
  will replace both columns.

## 2. Operational rehearsal (automated)

**All suites with the Operator in Lushly.**
`npm run test:browser -- --ui=lushly` runs every existing Operator suite
unchanged. A test-only preload saves the interface choice the way the Settings
switch does, and fails a suite if any Operator page opened in the other
interface.

| Suite | Covers | Lushly | Classic |
|---|---|---|---|
| listening | live captions, detection, queue, auto-push, projection | PASS | PASS |
| mic-lifecycle | Start/Stop, the microphone released, Whisper double-check, captions rebuilt after going deaf, blocked captions falling back to Whisper, the engine label (60 checks) | PASS | PASS |
| regression | queue, repeated references, next/previous verse, push and clear, shortcuts | PASS | PASS |
| screen-guard | screen connection, stale screens, recovery after reconnect | PASS | PASS |
| sermon-virtualset | sermon notes on and off screen, virtual set | PASS | PASS |
| translations | translation switching, spoken switching updating the projection | PASS | PASS |
| setup-database | Setup, database health and backup (no Operator page) | PASS | PASS |

Every Operator page in the Lushly run carried the Lushly stylesheet, counted
per suite.

**New: listening safety** (`test/browser/lushly-live-safety.js`, 30 checks,
passing). The test runs:

- a real listening session, with Chromium's fake microphone through the real
  audio pipeline;
- scripted Chrome captions, and Whisper answered by a stand-in;
- John 3:16 on a connected projection page.

It then uses each of the following:

- the palette: opened, "clear" typed then Esc; Space, M, R, →, ↓, H and −
  pressed inside it; closed by clicking outside; the "Theme: light" and
  "Fold the rail" commands;
- Ctrl+\;
- Appearance: theme, contrast and motion;
- an appearance change from another tab;
- Settings → Interface → Classic while listening;
- "Back to Classic" while listening.

After every action, the test confirmed:

- the same microphone stream, AudioContext and caption recogniser were still
  live, with no restarts;
- the label still read "Listening…";
- the projection still showed John 3:16.

Afterwards:

- captions were still detected;
- a repeated reference was not queued twice;
- an explicit palette "Clear the screens" did clear;
- Stop released the microphone;
- switching interface when not listening reloaded the Operator and left the
  projection untouched.

Adjusting the test showed something worth knowing. Classic's own deaf-caption
watchdog rebuilds the captions when speech is heard but no words arrive.
That is correct behaviour and has nothing to do with Lushly. The test now
feeds words while speech plays, so any restart caused by a Lushly control
would show.

**Still to do on the workstation:** steps 1–16 and S1–S8 of the rehearsal
checklist, with the real microphone, Whisper key, projector and vMix machine.

## 3. Display validation

`test/browser/lushly-displays.js` runs the real migrated pages:

- **Pages:** Operator in Classic, Operator in Lushly, Health, Settings, Songs,
  Bibles and About.
- **Operator set-up:** six queue items, one verse on screen.

| Display | CSS viewport | Lushly root type | Result |
|---|---|---:|---|
| 1920×1080 | 1920×1080 @1 | 15 px | pass |
| 2560×1440 | 2560×1440 @1 | 17 px | pass |
| 3840×2160 at 100 % | 3840×2160 @1 | 22 px | pass (see note) |
| 3840×2160 at 150 % | 2560×1440 @1.5 | 17 px | pass |
| 3840×2160 at 200 % | 1920×1080 @2 | 15 px | pass |
| 3440×1440 ultrawide | 3440×1440 @1 | 17 px, queue in its own column | pass |
| 1440×900 high-DPI laptop | 1440×900 @2 | 15 px | pass |
| Chrome zoom 125 % (on 1080p) | 1536×864 @1.25 | 15 px | pass |
| Chrome zoom 150 % | 1280×720 @1.5 | 15 px | pass |
| Chrome zoom 200 % | 960×540 @2 | 15 px | pass (page scrolls, see note) |

Checked on every page:

- no sideways scrolling, and no control cut off at the right;
- no page errors;
- no visible text smaller than 9 CSS px;
- the root type size follows the display.

On the Operator, it also checked that the page itself does not scroll, that
Push, the On Screen card and the transport are fully in view, and that the
queue starts in view.

**Found and fixed:**

- **Key hints.** The Ctrl K hints on the supporting pages were 8.8 px. They
  now have a floor of 0.6875 rem (10.3 px).
- **Rail labels.** Below 1180 px wide, Classic's rule shrank the Lushly rail
  labels to 8.25 px. Lushly now keeps them at 0.625 rem; they wrap onto two
  lines at 200 % zoom.

**Notes:**

- **4K at 100 % scaling.** The type grows to 22 px, but on a 27–32" screen the
  Operator is still small, with a lot of empty transcription space. Most 4K
  screens run at 150 % or 200 % system scaling, and both of those pass. If the
  booth uses 4K at 100 %, the new Interface size control (§3a) at 150 % gives
  the 1440p layout.
- **Chrome zoom 200 % on a 1080p screen** leaves 960×540 CSS px. That is below
  the Operator's design minimum of 1024×600, so the Operator page scrolls, in
  Classic as well. Nothing is cut off.
- **Short screens.** At 720 CSS px of height and below, the queue scrolls
  inside its own panel, in both interfaces.

40 screenshots are in `docs/design/screenshots/displays/`. The Operator is
shown in both interfaces on every display; the other pages on four
representative displays. The results are in `results.json` in the same
folder.

## 3a. Interface size (added before the workstation rehearsal)

**What it is.** The Lushly Operator's Appearance panel (the sun button)
now has an **Interface size** setting: 100, 110, 125, 150, 175 or 200 %.
It is saved in the browser (`localStorage`), so it applies to that browser
profile and that Di.Verse address (scheme, host and port) only, not to the
whole computer: another browser or profile, or the rehearsal on port 3100,
keeps its own size. Changing it resizes the Operator in place, with no
reload. It can also be set from the palette ("Larger interface", "Smaller
interface", "Interface size: 100 %").

**How it works.**

- It scales the whole Operator, Classic's own pixel sizes included, the way
  Chrome zoom does.
- Lushly's layout bands and type sizes are worked out from the effective size
  (window ÷ interface size) rather than from media queries.
- `vh`/`vw` are divided by it, so the Operator still fits the window exactly.
- Classic is untouched: none of this runs in Classic.

**Consistent layouts, tested.** For every size, the Operator lays out
exactly as Chrome zoom does at the same factor: the same layout band, the
same type size, and Push, On Screen, the queue, the rail, the command bar and
the search field in the same place, to within 3 px. This is checked on 10
set-ups: 4K at 150/175/200 %, ultrawide and 1440p at 125 %, 1080p at
110/125/150 %, and two fallback cases.

**Fallback.** A size that would leave less than 1024 × 600 for the Operator
(its design minimum) is greyed out. A saved size that doesn't fit, for
example after moving to a smaller screen, falls back to the largest that
fits, and the panel says so.

**Degraded viewport (new).** A fallback still meets the minimum. A window
below 1024 × 600 even at 100 % cannot, and is now treated separately:

- the Operator marks it (`data-ly-below-min="W×H"`);
- a **"Window too small"** item appears in the status bar beside Screens,
  with the window size when there is room (for example "Window too small ·
  1200×560");
- clicking it opens Appearance, which explains: "This window is 1000 × 640,
  smaller than the 1024 × 600 the Operator is designed for, even at 100 %
  (width 1000 of 1024). Some controls may be cramped, cut off or need
  scrolling. Make the window larger, use full screen, or lower the display
  scaling in the system settings."
- nothing is hidden or disabled, and it clears as soon as the window is
  large enough.

The display matrix checks it in view at 960 × 540 (1080p at Chrome zoom
200 %) and absent on every display that meets the minimum.
Screenshot: `operator-lushly-960x540-degraded.png` (Appearance opened from
the notice).

**Removed: 90 %.** The smallest visible text would have been 8.4 px, so the
setting starts at 100 %.

**Safety.** The listening-safety test now changes the interface size four
times from the panel and twice from the palette while listening. Listening
continued on the same session each time, and the projection kept its verse.
It also checks that the panel says where the size is saved (30 of 30
checks).

**Where it is saved.** The size is kept in the browser's `localStorage`. It
belongs to one browser profile and one Di.Verse address (scheme, host and
port), not to the computer. The panel names the exact origin ("Saved in
this browser profile for http://localhost:3000 only, not system-wide:
another browser, browser profile or address (scheme, host and port) keeps its
own size"), and the Appearance heading reads
"this browser". So a size chosen in the rehearsal on port 3100 does not reach
the installed Operator on port 3000, nor another browser or profile.

**All Operator suites at a size, strictly checked.** With `--size`, the
test-only preload (`test/browser/operator-ui.js`) has every Operator page
report, from inside the page, the size it actually runs at. It works out the
expected size for each window itself: the requested size if it leaves at
least 1024 × 600, otherwise the largest smaller one. The suite **fails** if
any Operator page:

- runs at another size, or ignores the size;
- is marked at a size that is not applied (zoom and `--ly-z`);
- falls back without marking the requested size as capped, or is marked
  capped at the requested size;
- does not report at all, or opens in Classic;
- is below 1024 × 600 even at 100 % but not marked degraded, or doesn't
  show the operator the "Window too small" notice;
- meets the minimum but is marked degraded.

Fallbacks and degraded windows are asserted and listed separately, for
example:

```
fallback ✓ 1440×900 window: 2 does not fit, 1.25 used, as expected
fallback ✓ 1000×640 window: 1.5 does not fit, 1 used, as expected
degraded ✓ 1000×640 window: below the 1024 × 600 minimum even at 100 %, marked degraded and the operator told, as expected
```

A self-test (`test/browser/operator-ui-preload.js`, part of the browser gate)
proves the checks work, with 12 cases. Six must pass:

- a size that fits;
- a `browser.newPage()` context;
- a fallback that is not degraded (1280 × 720 at 125 %);
- exactly the minimum, 1024 × 600, which is not degraded;
- a fallback that is also degraded (1000 × 640 at 150 %);
- a degraded window with no fallback (1200 × 560 at 100 %).

Six must **fail**:

- a page that runs at another size, or at 100 %;
- a degraded window left unmarked;
- a degraded window with the notice hidden;
- a window that meets the minimum but is marked degraded;
- a page in Classic.

- `npm run test:browser -- --ui=lushly --size=1.25`: 7 of 7, all 9 Operator
  page loads at 125 %, 0 fallbacks.
- `--size=2` (6 suites): 6 of 6, all 9 page loads fell back as expected,
  each asserted (1.25 in 1440 × 900 windows, 1.5 in 1600 × 950).

While making it strict, a defect in the preload itself turned up: a suite
that used `browser.newPage()` set up its context twice. It is fixed, and the
self-test covers it.

**Workstation.** The rehearsal guide now asks you to choose the size from the
operator's seat and to rehearse at it (checklist step S9). To measure Lushly
at that size:

```sh
node scripts/measure-operator-ui.js --chrome --runs=5 --lushly-size=1.5
```

Screenshots: `operator-lushly-3840x2160-size150.jpg`, `-size200.jpg`,
`operator-lushly-3440x1440-size125.jpg` and
`operator-lushly-1920x1080-size125.jpg`.

## 4. Outstanding polish (for approval)

- **About page.** `ABOUT_PROPOSAL.md` covers:
  - v1.0 → v1.12;
  - Node.js v20 → Node.js 22;
  - Claude Haiku 4.5;
  - Whisper (Groq or OpenAI);
  - Chrome captions and API.Bible added.

  Compatibility, revised and verified with sources (4 December 2026). The
  card now separates what runs from what is recommended:
  - **Runs on macOS 13 Ventura or later.** My earlier "macOS 12+" is
    superseded: Chrome 150 was the last version for macOS 12, and Chrome 151
    (28 July 2026) needs macOS 13. The Operator's captions need Chrome.
  - **Recommended: macOS 15 Sequoia or later.** This is a security
    baseline, not a compatibility limit, and Apple publishes no
    end-of-support dates. macOS 15, 26 and 27 are in Apple's recent security
    rounds (14 September to 9 November 2026). macOS 14 Sonoma received
    14.8.9 on 6 August 2026 but is absent from the later rounds; macOS 13's
    most recent security release found is 13.7.8 (August 2025). Only the
    latest macOS gets every fix. macOS 27 needs Apple silicon, so an Intel
    Mac stops at 26.
  - **Windows 10 (22H2) runs, but only with ESU.** Its support ended on
    14 October 2025. It now gets security updates only through Extended
    Security Updates (free for consumers to 12 October 2027, paid for
    organisations to 10 October 2028). **Recommended: Windows 11.**
  - Apple's and Microsoft's own pages were unreachable from the test
    machine; those rows rely on dated reporting and should be re-checked on
    the vendors' pages before publishing.
  - Note, no change proposed: Node 22 gets security fixes until 30 April
    2027. The choice between Node 24 and Node 26 is prepared separately in
    `docs/engineering/NODE_RUNTIME_DECISION.md`.
  - **Version:** the release-candidate branch is named v1.12.1, but its
    `package.json` reads 1.12.0. "v1.12" is right either way.

  For your confirmation: the pilot card (the date has passed), the e-mail
  spelling, and the "Bible-translation switching" wording. **Not applied.**
- **Design-system name.** Lushly is approved and used throughout.
- **Component names pending approval:** Nave, Vellum, Glass, Accent, Status
  Aperture. None appears in user-facing text; they exist only as internal CSS
  names (for example `--vellum-sunk`), which can be renamed mechanically.
- **Gold On Screen tally.** The change to a gold On Screen tally (from
  Phase 2) is still awaiting your approval.

## 4a. Runtime and CI (prepared for decision, nothing changed)

- **Node runtime:** `docs/engineering/NODE_RUNTIME_DECISION.md` compares
  Node 22 → 24 and Node 26. It recommends Node 24 in Q1 2027: Tier 1 on
  both Intel and Apple silicon Macs until April 2028. Node 26's Intel tier
  is already lower. The packaged runtime is unchanged.
- **CI:** `docs/engineering/CI_RELEASE_GATE.md`. The Lushly commits have no
  GitHub runs because the existing workflow triggers only on `main`,
  `release/**` and pull requests into `main`. The gate so far is local
  only. A separate, test-only release gate is proposed in
  `docs/engineering/ci/release-gate.proposed.yml`, not activated.

## 5. Outstanding issues

1. Workstation measurements and the hands-on rehearsal: not done (no access).
   This is the remaining condition before Lushly can become the default.
2. Lushly opens 45–90 ms slower (measured on the cloud machine). Steps, pushes
   and idle cost are unchanged.
3. ~~4K at 100 % scaling looks small~~: resolved by Interface size (§3a).
4. About-page corrections, component names and the gold tally: awaiting your
   approval.

## Test status on this branch

Final run on 5 December 2026, Node 22.23.5, at d0d766e (code unchanged
since then): `npm test` 265 pass, 3 skipped, 0 fail; default gate 12/12;
`--ui=lushly` 7/7; `--size=1.25` 7/7, with 9 of 9 page loads at 125 %;
`--size=2` 6/6, with 9 of 9 fallbacks asserted and 0 size failures. The same
suites also pass on Node 24.23.0 and 26.14.0
(`docs/engineering/NODE_RUNTIME_DECISION.md`).

| Run | Result |
|---|---|
| `npm test` | 268 tests: 265 pass, 3 skipped, 0 fail |
| Browser gate, default (12 suites, Operator in Classic; the Lushly suites and the preload self-test set their own interface) | 12 of 12 pass (re-run 4 December 2026, with the preload self-test added). In an earlier round lushly-live-safety failed on a race in the test itself: the screen check read hidden text. It was fixed, and the suite then passed 5 times in a row. |
| Browser gate with `--ui=lushly` (7 Operator suites) | 7 of 7 pass |
| Contrast (WCAG 2.2 AA, dark, light and both high-contrast modes), run inside lushly-pages (78 checks) and operator-lushly (55 checks) | pass |
| Display matrix, with interface sizes and the degraded-viewport notice | 416 of 416 |
| Listening safety | 30 of 30 |
| Operator suites at interface size 125 % (`--ui=lushly --size=1.25`), strict preload | 7 of 7; 9 of 9 page loads at 125 % |
| Operator suites at interface size 200 % (6 suites, all windows too small) | 6 of 6; 9 of 9 page loads fell back as expected, each asserted |
| Interface-size preload self-test | 12 of 12 (6 cases must fail, and do) |
