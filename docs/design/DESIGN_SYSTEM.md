# Lushly — the Di.Verse design system

Lushly is the visual and interaction system for every Di.Verse screen the
operator uses. It replaces the separate looks of the Operator (fixed 14 px
navy), the admin pages (centred columns, link navigation) and setup with one
application. The projection canvas is deliberately outside it.

Status: specification, foundation and representative prototypes. The live
pages are unchanged; migration is planned below as independently testable
steps.

| Artefact | Path |
|---|---|
| Foundation stylesheet | `public/design/lushly.css` |
| Icon set (additions) | `public/design/icons-lushly.svg` (existing `/assets/icons.svg` is reused) |
| Prototypes | `public/design/prototypes/operator.html`, `library.html`, `diagnostics.html` (shared frame: `frame.js`) |
| Guarantees under test | `test/design-system.test.js` |
| Screenshots | `docs/design/screenshots/before/`, `docs/design/screenshots/after/` |

Open a prototype with the server running: `http://localhost:3000/design/prototypes/operator.html`.
Prototype URL options: `?theme=light`, `&contrast=high`, `&density=compact|spacious`,
`&motion=reduced`, `&sidebar=collapsed`, `&palette=1`, `&appearance=1`.

---

## 1. Principles

1. **Scripture first.** Nothing on screen competes with the verse that is live.
   The only warm colour in the interface means "live, on screen, or selected".
2. **State at a glance.** An operator glancing up mid-sermon must answer three
   questions in under a second: *Is it listening? What is on screen? What is
   about to go on screen?* Every Operator layout is judged against those three.
3. **Calm under pressure.** Refined states, not alarms. No flashing, no
   saturated fills, no colour as the only signal. A fault is announced once,
   with the recovery action beside it.
4. **Never slower.** Animation is decoration on top of an action that has
   already happened. Pushing a verse is never delayed by a transition.
5. **Glass is for chrome.** Translucent materials are reserved for navigation,
   toolbars, floating controls and contextual overlays. Scripture and content
   sit on opaque surfaces. Legibility wins every conflict.
6. **Adapt, don't stretch.** Larger displays get more useful columns and
   proportionally larger type, not wider empty panels.
7. **Built to last.** System fonts, CSS custom properties, no framework and no
   build step: nothing in Lushly depends on a library that will age out.

## 2. Identity

Lushly avoids the generic "rounded cards and gradients" dashboard by building
on four materials and three motifs that belong to Di.Verse.

> **Naming status.** *Lushly* is the approved name of the design system.
> The material and motif names below (Nave, Vellum, Glass, Accent, the Point,
> the Live Line, the Status Aperture) and the brand mark are **working names
> and proposals awaiting product-owner approval**. They are internal
> vocabulary only and appear nowhere in the interface; code identifiers use
> neutral terms (`--ink-*`, `--vellum`, `.glass`, `--accent-*`, `.pt`,
> `.aperture`) so renaming them later touches documentation, not behaviour.

**Materials**

| Material | Role | Treatment |
|---|---|---|
| **Nave** | The canvas: the quiet, dark room the content sits in | Blue-black ink ramp `--ink-0…5`, no texture |
| **Vellum** | Opaque content surfaces: transcript, queue, tables, scripture | `--vellum` with a 1 px hairline and a soft `--e1` shadow; never translucent |
| **Glass** | Chrome only: sidebar, command bar, transport, palette, popovers | `backdrop-filter` blur + saturation over a tint, specular 1 px top edge; opaque `--glass-solid` fallback |
| **Accent** | Warm gold light meaning *live / on screen / selected* | `--accent`, `--accent-text`, `--accent-soft`, `--accent-line` |

**Motifs**

- **The Point** — the full stop in *Di.Verse*, reused as the universal state
  glyph (`.pt`). Green = working, amber = needs attention, red = fault,
  hollow = standby/off, gold = live. A breathing point (`.pt.breathe`) is the
  only continuous motion in the interface and means "listening now"; it stops
  under reduced motion.
- **The Live Line** — a 2 px gold gradient along the top of the On Screen card.
  Where the Live Line is, the congregation is looking.
- **The Status Aperture** — one capsule in the command bar holding
  Listening · Captions · Whisper · Screens. It replaces the scattered WS / API /
  VAD badges. Each segment opens its detail and recovery action.
- **Brand mark** — a point of light above three lines of scripture (`l-mark`).

## 3. Platform and compatibility

Investigated before choosing any CSS feature:

| Surface | Runtime | Consequence |
|---|---|---|
| Operator, admin, setup, about, preacher | The packaged app's Node server opens them in the system **Google Chrome** (`server.js`: `open -a "Google Chrome"` / `start chrome`). Chrome is also required for live captions. Evergreen. | Modern CSS allowed: custom properties, grid, container queries, `:has()`, `color-mix()`, `backdrop-filter`. Each has a fallback where a missing feature would hurt (see below). |
| Projection (`public/projection/`) | **vMix Web Browser input** (embedded CEF, ≈ Chrome 86; older vMix may be older), and OBS / projector browsers | ES5 only, enforced by `test/vmixCompat.test.js` (no `inset`, flex `gap`, `aspect-ratio`, `:is()`, `?.`, `??`, arrows, `let`/`const`, template literals). **Never loads Lushly** — enforced by `test/design-system.test.js`. |

Fallbacks in Lushly:

- Glass: opaque `--glass-solid` first, translucency only inside
  `@supports (backdrop-filter…)`. High contrast forces the opaque surface.
- Root scaling uses `html.lushly-root` as well as `html:has(> body.lushly)`.
- Container queries only add columns; without them the default two-column
  layout still works.

The projection canvas stays distinct: no Operator chrome, no glass, no UI
fonts imposed. Its own look is governed by the projection theme and virtual
set work, not by Lushly.

## 4. Tokens

All tokens live on `.lushly` and are overridden by attributes on the same
element: `data-theme="light"`, `data-contrast="high"`,
`data-density="compact|spacious"`, `data-motion="reduced"`.

### Colour

| Token | Dark | Light | Use |
|---|---|---|---|
| `--ink-0…5` | `#05080E` → `#242D40` | `#E9E6E0` → `#E4E0D9` | Nave and control fills |
| `--vellum` / `-raised` / `-sunk` | ink-2 / ink-3 / ink-1 | `#FFF` / `#FFF` / `#F6F4F0` | Content surfaces |
| `--tx-1` | `#F3EFE7` | `#171A21` | Headings, scripture, values |
| `--tx-2` | `#BAC0CB` | `#474E5C` | Body |
| `--tx-3` | `#8D94A3` | `#646B79` | Secondary labels |
| `--tx-4` | `#5E6576` | `#7C8290` | Hints, placeholders, timestamps (≥ 3:1) |
| `--accent` / `--accent-text` | `#D7B46C` / `#E2C27F` | `#B8913F` / `#7D5E1A` | Live, selected, primary action |
| `--ok` `--at` `--ft` `--in` | `#62CC9B` `#E8B45C` `#EE736B` `#86A9E6` | `#1D7A4F` `#925F00` `#B3372F` `#2F5DA8` | Working, attention, fault, information |
| `--*-soft` | 12–13 % tints | 10–12 % tints | Chip and banner backgrounds |
| `--ln-1…3` | white at rising alpha | black at rising alpha | Hairlines, borders |

Colour is never the only signal: every state carries a word ("Writing",
"No key", "Held back") and a Point.

**Contrast guarantees (tested):** `--tx-1…3`, `--accent-text` and all four signal
colours reach **4.5:1** on every opaque surface in dark, light and both
high-contrast modes; chip text reaches 4.5:1 on its tinted background; the
gold button label reaches 4.5:1; hint text reaches 3:1. High contrast never
lowers any secondary text contrast. The test caught and fixed the light-theme
hint colour (was 2.63:1).

### Typography

System fonts only, so the app looks right offline and on any church computer.

| Role | Stack |
|---|---|
| UI | SF Pro Text / Display, Segoe UI Variable, Inter, system-ui |
| Scripture | Iowan Old Style, Charter, Palatino, Georgia (serif) |
| Mono | SF Mono, Cascadia Mono, Consolas |

Scale (rem): `--t-2xs` 0.6875 · `xs` 0.75 · `sm` 0.8125 · `md` 0.9375 ·
`lg` 1.0625 · `xl` 1.25 · `2xl` 1.5 · `3xl` 1.875 · `4xl` 2.375. Tabular
figures for references, counts and timings (`.num`, `.ref`). Eyebrow labels
are 0.6875 rem, 600 weight, 0.14 em tracking, upper case.

### Space, size, density

4-step spacing `--s-1…8` and control heights `--row`, `--row-lg` are multiplied
by `--d` (1 normal, 0.8 compact, 1.2 spacious), so density changes every
gap and control together without changing type size.

### Shape and elevation

Radii: `--r-xs` 0.375 · `sm` 0.5 · `md` 0.75 · `lg` 1 · `xl` 1.375 rem, and pill.
Elevation is quiet: `--e1` (content), `--e2` (chrome), `--e3` (overlays). On
dark, depth comes mostly from the ink ramp and hairlines, not from shadow.

### Motion

| Token | Duration | Use |
|---|---|---|
| `--m-press` | 90 ms | Button press scale (0.97) |
| `--m-quick` | 160 ms | Hover, focus, toggles |
| `--m-panel` | 240 ms | Sidebar, inspector |
| `--m-sheet` | 320 ms | Palette, modal sheets |

Easing `cubic-bezier(.2,.8,.2,1)`; spring `cubic-bezier(.3,1.25,.4,1)` only
for toggles. Rules:

- State changes are applied immediately; motion is visual only. A verse push
  sends to the projection before any Operator animation starts.
- The projection's own transitions are set by the projection, never by Lushly.
- `prefers-reduced-motion` and `data-motion="reduced"` set every duration to
  0 and stop the breathing Point (tested).

## 5. Display scaling and layout

The root font scales with the display so text and controls keep their
physical size:

| Viewport | Root |
|---|---|
| default (≤ 1440p) | 15 px |
| ≥ 2200 × 1300 (1440p high, 2.5K) | 17 px |
| ≥ 3000 × 1900 (4K) | 22 px |

An optional user scale (`html.lushly-root[data-ui-scale="0.9|1.1|1.25"]`)
sits on top for accessibility.

Layout uses **container queries in rem**, so breakpoints follow the content
area (which changes when the sidebar collapses) and scale with the root.

**Operator**

| Work area | Columns |
|---|---|
| < 100 rem | Listen · Program (narrow program) |
| default | Listen · Program (26 rem) |
| ≥ 128 rem (1440p, 4K) | Listen · Queue · Program |
| ≥ 180 rem (3440 ultrawide) | Listen · Queue · Program · Preview (16:9 output mirror + "up next in the sermon") |

The command bar narrows on `@media (max-width: 1700px)`: the search trigger
becomes an icon, secondary command-bar items hide, and the sidebar starts
collapsed. Verified at 1280×800, 1440×900 @2×, 1920×1080, 2560×1440,
3440×1440 and 3840×2160 with no horizontal overflow.

**Library**: list plus inspector (split view); the inspector folds away
below 95 rem. **Health & Reports**: readiness hero, check grid
(`auto-fill, minmax(21rem, 1fr)`), six-figure report strip (three columns
below 90 rem), timeline.

**Migrated Operator: layout bands and interface size**

The migrated Operator, `public/design/operator-lushly.css` on top of the
Classic page, has three layout bands:

- narrow, up to 1180 CSS px;
- mid;
- wide, from 1800 CSS px, with the queue in its own column.

It also takes the root type sizes above. Its head script works out the bands
from the effective size, meaning the window size divided by the **interface
size**, and sets them as `data-ly-w` and `data-ly-type`. They are not media
queries.

The interface size is chosen in Appearance (100, 110, 125, 150, 175 or
200 %). It is saved in the browser's `localStorage` under
`diverse.operatorScale`, so it belongs to one browser profile and one
Di.Verse address (origin: scheme, host and port). It is not system-wide:
another browser, another profile, or another address such as the rehearsal
on port 3100 keeps its own size. It scales the whole
Operator with CSS `zoom`, and `vh`/`vw` are divided by it.

The result is that an interface size of s lays the Operator out exactly as
Chrome zoom at s does: the same band, the same type size, and the main
controls in the same place. `test/browser/lushly-displays.js` checks this to
within 3 px on 10 display set-ups.

A size that would leave less than 1024 × 600 for the Operator is greyed out.
If a saved size no longer fits, for example on a smaller screen, the largest
size that fits is used, and the panel says so. On a 4K screen at 100 %
system scaling, 150 % gives the 1440p layout.

A window below 1024 × 600 even at 100 % is a **degraded viewport**, not a
fallback: no size can meet the minimum. The head script marks it
`data-ly-below-min="W×H"`, and a "Window too small" item appears in the
status bar beside Screens (with the window size when there is room). It opens
Appearance, which explains the cause and what to do: make the window larger,
use full screen, or lower the system display scaling. Nothing is hidden or
disabled; the Operator still works, but some controls may be cramped.

## 6. App frame and components

**Frame** (`.app`): glass sidebar · glass command bar · main area.

- **Sidebar** — Live, Scripture, Sermon Notes, Songs, Virtual Set, History;
  Library group (Bibles, Screens); footer (Health & Reports, Settings,
  Collapse). Current page: gold bar and `aria-current="page"`. Collapses to
  icons (`data-sidebar="collapsed"`, ⌘\).
- **Command bar** — page title, Status Aperture, page actions, search
  trigger (⌘K). On the Operator it also carries translation, display mode
  and Clear.

**As built (Phase 2).** `public/design/app-frame.js` builds the frame on any
page that opts in with `<body class="lushly" data-page data-title>` and
`#app.app > main.app-main` (an optional `#pageActions` moves into the command
bar). Sidebar: Live Operator; Library: Bibles, Songs; System: Health &
Reports, Settings; footer: About, Collapse. Status comes from
`GET /api/status` (`version`, `screens`, `staleScreens`, `operatorOpen`,
answered from memory, polled every 10 s while the page is visible). The
server holds no listening state, so the supporting pages show only what it
knows. Appearance lives in `localStorage` `diverse.appearance` and follows
across tabs. Links keep `?token=`.

**The Operator** does not use the frame. Its Lushly interface
(`operator-lushly.css`, `operator-lushly.js`) is a skin over the Classic
markup, loaded only when Settings, then Interface, is set to Lushly (or for
one visit with `?ui=lushly`). The Classic colour names point at Lushly
tokens through `.lushly-tokens` on `<html>`, a token-only scope that leaves
the Operator's own `.field` and `.palette` classes alone. Its overlays sit
in a `.lushly` host. The Status Aperture groups the Classic WS, API and
listening indicators and adds Screens; the On Screen header lights while
something is displayed; from 1800 CSS px the queue gets its own column.

**Controls**: `.btn` (default, `.accent` primary gold, `.quiet`, `.danger`,
`.lg`, `.icon-only`), `.kbd`, `.field` (with icon, `.lg`), `.seg` segmented
control (`aria-pressed`), `.switch`.

**Signals**: `.pt` Points, `.chip` (ok/at/ft/in/accent), `.meter` (confidence and
level), `.aperture`, `.banner` (one per problem, with its action), `.toast`
(transient confirmation; never for faults that need action).

**Content**: `.vellum`, `.vellum-sunk`, `.panel` / `.panel-head` /
`.panel-body`, `.empty`, `.table`, `.stat`.

**Overlays**: `.scrim`, `.palette` (command palette: scripture results and
commands in one list), `.menu` (contextual menu), `.inspector` (side sheet).

**Icons**: 24 px grid, 1.6 stroke, round caps. The existing
`/assets/icons.svg` set is kept; `icons-lushly.svg` adds l-mark, l-captions,
l-wave, l-screen, l-cast, l-command, l-spark, l-sidebar, l-sun, l-moon,
l-library, l-gauge, l-report, l-update, l-globe, l-layout, l-chevron, l-more,
l-keyboard, l-pin, l-shield, l-return.

## 7. Operator state model

Each live-service concern has one home and one visual vocabulary.

| Concern | Home | States |
|---|---|---|
| Microphone / listening | Aperture segment 1 + engine strip level meter | Listening (breathing green) · Paused (hollow) · No input (amber, "check the mic") · Denied (red, how to allow) |
| Captions | Aperture segment 2 + engine strip | Writing · Restarting (amber, count) · Stopped (red, Whisper covering or not) |
| Whisper backup | Aperture segment 3 | Standby (hollow) · Covering (green) · Checking a reference · No key (amber) |
| Detection | Engine strip | Local, latency in ms; AI paraphrase on/off |
| Queue / pending | Queue panel | Each item shows its path: Said · Quote · Typed · Suggestion · Whisper check (amber, with the conflicting reading) |
| On screen | On Screen card with the Live Line | Reference, translation, verse; per-screen Points ("Projector ●  vMix ●"); "painted N ms" |
| Translation | Command bar select | Current edition; spoken switches confirm in a toast |
| Next verse | Glass transport under On Screen | Previous / next verse named ("Verse 27", "Verse 29"); ←/→ |
| Sermon notes | Note-on-air row | Note title on air, Hide (H) |
| Projection connection | Aperture segment 4 | N screens; a dropped screen turns its Point red and raises one banner |
| Errors and recovery | One banner at the top of the affected area | Says what happened, what still works, and the one action that fixes it |

A Whisper disagreement is shown as information on the queued item ("Captions
showed Isaiah 59:19 for the same words"), never as an alarm, and never pushes
on its own — matching the v1.12.1 behaviour.

## 8. Accessibility and input

- WCAG AA contrast in all modes (tested), 3 px focus rings under high
  contrast, a focus ring guaranteed on every focusable element.
- Everything is reachable by keyboard. **Existing shortcuts are preserved
  exactly**: `/` quick search · Space push selected · R push reference ·
  O open story · Esc clear · M display mode · ←/→ and PageUp/PageDown verse ·
  Shift+←/→ chapter · ↑/↓ queue · +/− font size · H hide note · Alt+1…7 views.
  Added: **⌘K / Ctrl+K** command palette, **⌘\ / Ctrl+\\** sidebar (on
  the Operator: folds the section rail). Both are Lushly-only; with the
  palette open, Esc closes it and never clears the screens.
- Measured, not assumed: `test/browser/contrast.js` checks every visible
  text node against the background behind it, in all four modes, on every
  Operator section and every supporting page.
- Appearance preferences: theme (dark, light, system), contrast (normal,
  high), density (compact, comfortable, spacious), motion (system, reduced),
  UI scale.
- Status is never colour-only; Points always pair with words.

## 9. Coverage map

| Module | Lushly pattern | Prototype |
|---|---|---|
| Dashboard / Live Operator | Frame + Listen · Queue · Program · Preview | `operator.html` |
| Scripture search | Command palette + Scripture view (list + reader) | palette in `operator.html` |
| Queue | Queue panel (in program column or own column) | `operator.html` |
| Bible library, translation management | List + inspector | `library.html` |
| Sermon notes | List + editor, note-on-air row | (pattern: list + inspector) |
| Songs | List + inspector, as Library | (pattern) |
| Projection configuration, virtual sets | Settings sheet + 16:9 live preview | (preview column in `operator.html`) |
| Settings | Grouped sections with `.switch`, `.seg`, `.field` | (pattern) |
| Diagnostics, session reports | Readiness hero, check grid, report strip, timeline | `diagnostics.html` |
| Updates, system info | Check cards in Health & Reports | `diagnostics.html` |
| Setup (first run) | Same frame without sidebar; one step per panel | (pattern) |
| Projection canvas | **Out of scope by design** | — |

## 10. Audit of the current interface

From `docs/design/screenshots/before/` (operator, setup, admin, Bibles admin,
about, preacher at 1440×900 @2×, 1920×1080, 2560×1440, 3440×1440, 3840×2160):

- The Operator is fixed at 14 px: tiny on 4K, with large empty regions; the
  program column is fixed at 372 px at every size.
- Status is scattered across jargon badges (WS, API, VAD); the speech engine
  label is buried.
- Admin, setup and about are centred columns linked by text links, so they
  read as separate tools rather than one application.
- **Bug:** the setup privacy checkbox is misaligned with its label.
- **Bug:** the Songs admin empty-state icon overlaps its text.
- The preacher page is projection-like and fine as it is.

## 11. Migration plan

Each step is a separate, revertible commit with its own checks. Throughout:
element IDs, function names, API routes, WebSocket messages, keyboard
shortcuts and database access stay exactly as they are, because the browser
suite (`npm run test:browser`) drives the pages through them.

1. **Foundation (this branch).** `lushly.css`, icons, prototypes, tests. No
   live page changes.
2. **Fix the two audit bugs** on the current pages (setup checkbox, Songs
   empty state). Small, independent.
3. **About and Setup** move to Lushly (lowest risk; no live controls).
   Check: page tests, browser setup suite, before/after screenshots.
4. **Admin pages** (Bibles, Songs, translations, backups) move into the app
   frame with the list + inspector pattern. Check: admin API tests, library
   and translation tests, browser admin suite.
5. **Health & Reports**: diagnostics and session report adopt the
   `diagnostics.html` layout, reading the existing `/api/diagnostics` and
   session report data. Check: diagnostics and session-report tests.
6. **Operator, in three steps behind an appearance switch** (Classic /
   Lushly, default Classic until signed off on hardware):
   a. frame, command bar and Status Aperture;
   b. Listen and Program columns, On Screen card, transport, queue;
   c. container-query columns (queue, preview) and command palette.
   Check after each: full `npm test`, the 7 browser suites, vMix projection
   suite unchanged, keyboard map test, screenshots at all five sizes.
7. **Switch default to Lushly** after a live-service rehearsal on the
   church hardware; keep Classic for one release, then remove it.

The projection page is never part of any step.

**Status (branch `design/lushly-migration`):** steps 1–6 done. Supporting
pages are on Lushly by default; the Operator's Lushly interface is a
preview behind the switch. Step 7 waits for the rehearsal on the church
workstation. Page-by-page: `docs/design/MIGRATION_CHECKLIST.md`.

## 12. Verification so far

- `npm test`: 268 tests, 265 pass, 3 skipped (unchanged count of skips).
- `npm run test:browser`: 9 suites pass, including the Classic Operator
  suites unchanged (listening, mic lifecycle, regression, screen guard,
  sermon and virtual set, setup database, translations) and two new ones:
  `lushly-pages` (78 checks) and `operator-lushly` (55 checks).
- `test/design-system.test.js`: 21 token checks (contrast in four modes,
  reduced motion, glass fallback, projection isolation, scoping).
- Contrast measured in the real pages (`test/browser/contrast.js`): every
  visible text node meets WCAG 2.2 AA in dark, light and both high-contrast
  modes, on all seven Operator sections and every supporting page. The scan
  found and fixed eight failures (key hints, timeline times, wordmark dot,
  search placeholder, amber aperture segment).
- Layout: no sideways or page scrolling at 1024×640, 1280×720 @1.25,
  1366×768 (@1.5 for supporting pages), 1440×900 @2, 1920×1080,
  2560×1440 @1.5 and 125 % text; Push and transport at least 24 px.
- Screenshots of the real pages, before and after:
  `docs/design/screenshots/migration/` (44 images: every page at 1366×768
  and 1920×1080, the Operator also at 1024×640, 1440×900 @2 and 2560×1440;
  light and high-contrast variants).

### Performance: Operator, Classic vs Lushly

`scripts/measure-operator-ui.js`, median of 5 runs, 1920×1080, Chromium
157 on a 4-core 2.1 GHz Xeon (a cloud machine, not the church workstation).
Raw results: `docs/design/perf/`.

| Measure | Classic | Lushly | Classic, CPU ×4 | Lushly, CPU ×4 |
|---|---:|---:|---:|---:|
| Page load (once per service) | 55 ms | 109 ms | 244 ms | 335 ms |
| Busy time at idle | 0.11 ms/s | 0.13 ms/s | 0.25 ms/s | 0.35 ms/s |
| Running animations at idle | 0 | 0 | 0 | 0 |
| Rendered elements with blur | 0 | 0 | 0 | 0 |
| → next verse until painted (median) | 44.8 ms | 44.9 ms | 58.6 ms | 58.5 ms |
| → next verse, worst of 20 | 61.5 ms | 62.1 ms | 64.4 ms | 64.7 ms |
| Style + layout per verse step | 0.44 ms | 0.76 ms | 1.82 ms | 3.53 ms |
| Frames over 50 ms while stepping | 0 | 0 | 0 | 0 |
| Style + layout, all 7 sections | 28 ms | 34 ms | 92 ms | 117 ms |
| JS heap | 3.78 MB | 3.83 MB | 3.78 MB | 3.82 MB |

Reading: Lushly costs about 50–90 ms once, when the page opens (two more
stylesheets), and well under one frame per verse step. Verse latency, frame
pacing, idle cost and memory are the same. Blur appears only while the
command palette is open. Re-run on the workstation with
`node scripts/measure-operator-ui.js --chrome --runs=5` (add
`--throttle=4` to see headroom) before Lushly can become the default.
