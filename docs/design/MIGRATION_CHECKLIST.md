# Lushly migration checklist

Branch `design/lushly-migration`, from the design-system checkpoint
`design/next-gen-ui` (8b692fa). Nothing here is merged into the release
branch or installed. Classic remains the Operator's default interface.

Status key: **Migrated**: on Lushly, in use by default. **Preview**: on
Lushly behind a switch, Classic is the default. **Unchanged by decision**:
reviewed and deliberately left as it is.

| Page | Route | Status | Commit |
|---|---|---|---|
| Live Operator | `/operator` | Preview (Classic default) | 19990f3 · 6e781fd · 0ea549f |
| Health & Reports | `/setup/#health` | Migrated | ba4e907 · 720be77 |
| Settings, database, this computer | `/setup/#settings`, `#database`, `#computer` | Migrated | ba4e907 |
| Songs library | `/admin` | Migrated | 39824ee |
| Bibles | `/admin/bibles.html` | Migrated | 39824ee |
| About | `/about` | Migrated | ba4e907 |
| Windows audio bridge | `/audio-bridge?token=…` | Migrated | 8b113cb |
| Preacher monitor | `/preacher` | Unchanged by decision | — |
| Projection canvas | `/projection` | Unchanged by design | — |

Removed: `public/assets/theme.css`, the v1.12 colour shim that only the four
migrated supporting pages loaded. Nothing references it any more.

## Per page

Every row below was checked in the real page, driven by a browser test
unless marked *visual*.

### Live Operator (`/operator`): Preview

- [x] Switch: Settings, then Interface (Classic default / Lushly preview), saved
      on this laptop; `?ui=lushly` / `?ui=classic` for one visit, not saved.
- [x] Never reloads while listening (saves for the next visit instead).
- [x] Classic loads no Lushly file and keeps its colours (tested).
- [x] All 87 Classic element IDs present in Lushly (tested).
- [x] Shortcuts unchanged: `/`, Enter, Space, Esc, M, ←/→, Alt+1…7 (tested);
      R, O, PageUp/PageDown, Shift+←/→, ↑/↓, +/−, H use the same Classic
      handlers, which Lushly does not touch.
- [x] Interface size 100–200 % in Appearance (saved per browser profile and Di.Verse address): the same
      layout as Chrome zoom at that size, never below 1024 × 600, no reload;
      a window below 1024 × 600 even at 100 % is marked degraded and shows
      "Window too small" (opens Appearance with the explanation)
      (tested in `lushly-displays`, `lushly-live-safety`, and every Operator
      suite with `--size=1.25`).
- [x] Added in Lushly only: Ctrl/⌘+K palette, Ctrl/⌘+\ rail fold. With the
      palette open, Esc closes it and does not clear the screens (tested).
- [x] Stage a: command bar, Status Aperture (WS, API, listening, Screens
      from `/api/status`), Appearance shared with the other pages.
- [x] Stage b: rail, cards, every section, On Screen card lit while
      something is displayed, transport, queue, alerts, Push.
- [x] Stage c: queue in its own column from 1800 CSS px; command palette
      runs the Classic functions and opens other pages in a new tab.
- [x] Listening, queue logic, pushes, projection: same code paths (the
      skin adds no handler to them). Classic browser suites pass unchanged.
- [x] Every Operator browser suite passes with the Operator in Lushly
      (`npm run test:browser -- --ui=lushly`).
- [x] Listening safety: palette, appearance, rail fold and interface switch
      while listening never interrupt listening or clear the screen
      (`test/browser/lushly-live-safety.js`).
- [ ] **Full rehearsal on the church workstation** before Lushly can become
      the default: `docs/design/WORKSTATION_REHEARSAL.md`.

### Health & Reports (`/setup/#health`): Migrated

- [x] Readiness ring, one banner per failing or warning check, check grid.
- [x] Session report: success rate, from speech / typed, false alarms,
      disputed, captions working, mic level; "what to look at" and a
      time-ordered "what needs a look" list; wording only when privacy allows.
- [x] Fixed on the way: a missed example showed "null" with privacy off.

### Settings, database, this computer (`/setup/`): Migrated

- [x] Keys and links, privacy switch (round trip tested), backup / restore,
      stop Di.Verse. All IDs and API calls unchanged.
- [x] Fixed: privacy checkbox misaligned with its label (audit bug).
- [x] Links to `#settings` land on the section even as the page fills in.

### Songs library (`/admin`): Migrated

- [x] Create from pasted lyrics, edit, add and remove slides, delete (tested).
- [x] Song list items open with Enter / Space; labels tied to their fields.
- [x] Fixed: empty-state icon overlapping its text (audit bug).

### Bibles (`/admin/bibles.html`): Migrated

- [x] Installed list, both import forms with their guards (tested).

### About (`/about`): Migrated

- [x] Content unchanged. Corrections (v1.12, Node.js 22 and others) are
      proposed in `docs/design/ABOUT_PROPOSAL.md`, awaiting approval.

### Windows audio bridge (`/audio-bridge`): Migrated

- [x] Same IDs, script and wording; status line announced to screen readers.
- [x] Pairing-token checks unchanged (`test/server.test.js`).

### Preacher monitor (`/preacher`): Unchanged by decision

Read at a distance on a phone or confidence monitor: large type, high
contrast, no controls. The audit found it fine; restyling it would add
nothing for the preacher. Revisit only if it gains controls.

### Projection (`/projection`): Unchanged by design

Rendered by vMix's browser (Chrome 86, ES5). It never loads Lushly
(`test/design-system.test.js`), and the audience never sees Operator chrome.

## Cross-cutting checks

- [x] Every app page except the Operator shares one frame: sidebar, command
      bar, Ctrl/⌘+K navigation, appearance, status from `/api/status`.
- [x] No sideways scrolling at 1024×640, 1280×720 @1.25, 1366×768,
      1440×900 @2, 1920×1080, 2560×1440 @1.5, and 125 % text (tested).
- [x] Display matrix on the real pages: 1920×1080, 2560×1440, 3840×2160 at
      100/150/200 % scaling, 3440×1440, 1440×900 @2, Chrome zoom 125/150/200 %
      (`test/browser/lushly-displays.js`, screenshots in
      `docs/design/screenshots/displays/`).
- [x] WCAG 2.2 AA text contrast in dark, light and both high-contrast modes
      on every Operator section and every supporting page (tested).
- [x] Visible focus on every control; keyboard reach; reduced motion stops
      the remaining animations; Push and the transport are at least 24 px.
- [x] Performance measured (`docs/design/DESIGN_SYSTEM.md` §12): same verse
      latency and frame pacing as Classic, no idle animation, no blur except
      the open palette; about 50–90 ms more on the one-time page load.
- [x] Before / after screenshots of every page:
      `docs/design/screenshots/migration/` (`before-*`, `after-*`).
- [ ] Workstation measurement and full rehearsal (Operator default stays
      Classic until both are done). Kit: `scripts/rehearsal.js`,
      `scripts/measure-operator-ui.js`, `docs/design/WORKSTATION_REHEARSAL.md`.
