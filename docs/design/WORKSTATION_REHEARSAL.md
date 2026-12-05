# Lushly rehearsal on the church workstation

How to measure and rehearse the Lushly Operator against Classic on the church
workstation, **without changing the installed Di.Verse**. Allow about an hour:
15 minutes to set up, 15 to measure, 30 for the rehearsal.

What stays untouched:

- **The installed app.** It is not updated, reinstalled or restarted, and its
  data folder is never written to. The scripts copy the data folder, never
  open it, and compare every database file (size, time and SHA-256) before
  and after.
- **The installed Operator's interface.** The rehearsal runs on port 3100 and
  the installed app on 3000. Browsers keep settings per port, so choosing
  Lushly in the rehearsal never changes what the installed Operator opens in.
- **vMix.** The rehearsal does not use the vMix address from `.env` unless you
  pass `--with-vmix`, so it cannot switch the live production by accident.
- **The Bibles.** Nothing is seeded or imported. The rehearsal uses a snapshot
  of the installed data, and the snapshot is deleted when you stop it.

## 1. Set up (once)

You need Node.js 22 and Git on the workstation. Installing them leaves the
installed Di.Verse as it is, since the app carries its own copy of Node.
Google Chrome should already be installed.

**Mac** (Terminal):

```sh
mkdir -p ~/DiVerse-rehearsal && cd ~/DiVerse-rehearsal
git clone --branch design/lushly-validation https://github.com/AndreOmniBarry/Di.Verse.git code
cd code
npm ci
```

**Windows** (PowerShell):

```powershell
mkdir $HOME\DiVerse-rehearsal; cd $HOME\DiVerse-rehearsal
git clone --branch design/lushly-validation https://github.com/AndreOmniBarry/Di.Verse.git code
cd code
npm ci
```

`npm ci` installs into the `code` folder only. The scripts find the installed
data folder on their own:

- Mac: `~/Library/Application Support/Di.Verse`
- Windows: `%APPDATA%\Di.Verse`

If the data is somewhere else, for example a backup copy on a USB stick, add
`--from=<that folder>` to every command below.

## 2. Measure Classic against Lushly

Use the same conditions for both: the operator laptop on mains power, the
Operator display connected at its usual resolution, other apps closed and the
installed Di.Verse idle (it may stay open). The script runs both interfaces
in the same browser with the same data and window size, and alternates which
one goes first on each run.

```sh
node scripts/measure-operator-ui.js --chrome --runs=5 --out=workstation-1920.json
```

If the Operator display is not 1920×1080, measure at its real size as well,
for example:

```sh
node scripts/measure-operator-ui.js --chrome --runs=5 --size=2560x1440 --out=workstation-2560.json
```

If the Operator will run at an interface size other than 100 % (for example
150 % on a 4K screen, see section 4), measure Lushly at that size too:

```sh
node scripts/measure-operator-ui.js --chrome --runs=5 --size=3840x2160 --lushly-size=1.5 --out=workstation-4k-150.json
```

Each run takes about 2 minutes, and the script prints a table at the end:

| Measure | What it is |
|---|---|
| `loadMs`, `fcpMs` | Opening the Operator: until the page has loaded, and until anything is drawn |
| `idleBusyMsPerSec` | Work the page does per second with nothing happening |
| `runningAnimations`, `backdropFilterElements` | Anything animating or blurring at rest (expected 0) |
| `stepMedianMs`, `stepMaxMs` | → to the next verse, until the On Screen card has painted (includes the verse lookup) |
| `stepStyleLayoutMs` | Rendering cost of each step |
| `longFrames` / `frames` | Frames over 50 ms while stepping through 20 verses (expected 0) |
| `sectionsStyleLayoutMs` | Rendering cost of switching through all 7 sections |
| `heapMB` | Memory used by the page |

The line `Bibles: snapshot of … (installed files unchanged)` confirms that the
installed data was not touched.

What to look for:

- **Verse step:** Lushly within a few milliseconds of Classic.
- **Long frames:** 0 for both.
- **Idle:** about the same for both.
- **Load:** Lushly is expected to take longer, about 50–90 ms on the cloud
  test machine, because it loads two more stylesheets. That cost is paid once,
  when the Operator opens.

For comparison, the cloud test machine (4 cores, Chromium) measured:

| | Classic | Lushly |
|---|---:|---:|
| Load | 55 ms | 109 ms |
| Verse step | 44.8 ms | 44.9 ms |
| Long frames | 0 | 0 |

The full figures are in `docs/design/perf/`.

Keep the `workstation-*.json` files and send them back with the checklist.

## 3. Start the rehearsal copy

```sh
node scripts/rehearsal.js --with-keys
```

`--with-keys` copies the keys (`.env`, never shown on screen) so that the
Whisper double-check and AI detection can be rehearsed. Leave it out to
rehearse without them.

The script prints:

- each database copied, with its size and "integrity ok";
- "installed files unchanged";
- the addresses to open:

```
Operator, Classic   http://localhost:3100/operator?ui=classic
Operator, Lushly    http://localhost:3100/operator?ui=lushly
Projection          http://localhost:3100/projection
Preacher monitor    http://localhost:3100/preacher
Health & Reports    http://localhost:3100/setup/#health
```

Open the Projection in a second Chrome window, on the projector or
confidence screen if it is free, or anywhere you can see it. Open the
Operator in Chrome.

`?ui=lushly` and `?ui=classic` apply to that one visit only. To keep Lushly
across reloads, go to Settings, then Interface, and choose Lushly preview.
That choice is saved for port 3100 only.

**Ctrl+C** stops the rehearsal copy, deletes the snapshot and confirms again
that the installed files are unchanged.

## 4. Rehearsal checklist

Do each step in Lushly. Where the result should be the same in Classic, do it
in Classic too (switch with `?ui=classic`), and note any difference. Read real
or rehearsed sermon passages into the microphone, the way the service runs.

| # | Step | What should happen | Classic | Lushly |
|---|---|---|---|---|
| 1 | Press **Start listening** (or the mic button) | The label reads "Listening…" and the aperture's listening light turns on; the microphone level moves | | |
| 2 | Speak a sentence | Live captions appear within about a second | | |
| 3 | Keep speaking for 30 s (with keys) | The engine label shows Whisper as well; the transcript is filled in | | |
| 4 | Say "turn with me to John 3:16" | John 3:16 joins the queue (pushed automatically if Auto push is on) | | |
| 5 | Say "Romans 8:28", then "John 3:16" again | Romans joins the queue; John 3:16 is not added twice | | |
| 6 | Select a queue item, press **Space** or **Push** | It appears on the Projection; the On Screen card lights up | | |
| 7 | **→** / **←** (or the transport buttons) | The next and previous verse on screen | | |
| 8 | Switch translation (Translation menu, or say "in the NIV") | The verse on screen changes translation | | |
| 9 | Sermon section: add a note, show it, hide it | The note appears on and leaves the Projection | | |
| 10 | **Esc** (no overlay open), or the **Clear** button | The screen clears | | |
| 11 | Close the Projection window, then reopen it | The aperture shows Screens 0, then 1; the reopened screen shows what is on air | | |
| 12 | Ctrl+C the rehearsal, then run `node scripts/rehearsal.js --with-keys` again | Operator and Projection reconnect on their own; press Start listening again | | |
| 13 | **/** then type a reference, Enter | Quick lookup goes on screen | | |
| 14 | **M**, **Alt+1…7**, **H**, **+/−**, **PageUp/PageDown** | The same as in Classic | | |
| 15 | Lushly: **Ctrl+K** (⌘K on a Mac), type "push", Enter | Pushes the selected verse | — | |
| 16 | Lushly: **Ctrl+\\** (⌘\\) | Folds and unfolds the rail | — | |

**Safety while listening.** Start listening, put a verse on screen, then do
each of the following. After every one, listening must still be on (label
"Listening…", captions still arriving) and the verse must still be on the
Projection.

| # | While listening, with a verse on screen | Lushly |
|---|---|---|
| S1 | Ctrl+K, type "clear", then **Esc** | |
| S2 | Ctrl+K, press Space, M, → inside the palette, then Esc | |
| S3 | Ctrl+K, then click outside the palette | |
| S4 | Appearance: change theme, contrast and motion, then Esc | |
| S5 | Ctrl+\\ twice | |
| S6 | Settings, then Interface: choose Classic | It must **not** reload; a notice says it takes effect next time |
| S7 | Appearance, then "Back to Classic" | The same: no reload while listening |
| S8 | Change the theme on the About page in another tab | The Operator follows, still listening |
| S9 | Appearance → Interface size: 125 %, then 150 %, then back | The Operator resizes in place; no reload, still listening |

Then Stop listening, and switch to Classic in Settings. The Operator reloads,
and the Projection keeps its verse.

**Displays.** If the workstation has a high-resolution or ultrawide screen,
open the Lushly Operator full screen on it and check the following:

- nothing is cut off;
- the page does not scroll;
- Push is visible;
- text is readable from the operator's seat.

Also try Chrome zoom at 125 % and 150 % (Ctrl/⌘ and +, then Ctrl/⌘ 0 to reset).

**Interface size (Lushly).** Use Appearance, the sun button in the command
bar, then Interface size (100–200 %). It sets the size of the whole Lushly
Operator and lays it out exactly as Chrome zoom would at that size. It is
saved in this Chrome profile for this address only: a size chosen in the
rehearsal (port 3100) does not carry over to the installed Operator (port
3000), or to another browser or profile. Choose it again there when Lushly
is adopted. Sizes too large for the window are greyed out. If the status
bar shows **Window too small**, the window is below the Operator's 1024 × 600
minimum even at 100 %: click it for the explanation, and note it in the
checklist with the window size.

1. From the operator's seat, find the smallest size at which the queue and
   the On Screen card read comfortably. On a 4K screen at 100 % system
   scaling, start at 150 %.
2. Run steps 1–16 at that size, or at least steps 4, 6, 7 and 10.
3. Note the chosen size in the checklist. It is the size to measure with
   `--lushly-size` (section 2).

## 5. Send back

- The `workstation-*.json` files from step 2.
- The checklist with Classic and Lushly columns filled in. A tick, or a note
  of what happened.
- A screenshot of anything that looked wrong, with the display size and zoom.

## 6. Afterwards

Ctrl+C the rehearsal copy. You can delete the `DiVerse-rehearsal` folder; the
installed app never used it. Nothing else needs undoing.

All of these automated browser tests already pass on the test machine:

- `node scripts/run-browser-tests.js --ui=lushly` runs every Operator suite
  with the Lushly interface.
- `node test/browser/lushly-live-safety.js` covers the safety checks above,
  with a simulated microphone.

The rehearsal confirms the same behaviour on the real hardware, microphone and
displays.
