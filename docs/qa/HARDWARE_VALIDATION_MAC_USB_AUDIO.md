# Hardware validation: Mac + Chrome + USB audio interface (v1.12.0 RC1, Track B)

For the church Mac running Di.Verse, with the preacher's microphone reaching it through a USB audio interface: a Focusrite, the mixer's own USB output, or a sound-desk feed into an interface. Run it on the RC1 candidate in a separate Chrome profile or window. Leave the live v1.11.1 installation untouched.

Record **outcome codes and timings only**. Do not keep recordings, transcripts or sermon text. The timing figures come from the Operator page itself. Only outcome codes, timings and device names go in the results table.

## 1. Before you start

**Audio routing (recommended)**

- **The feed:** take a dedicated send from the desk, such as a pre-fader aux or a matrix. It should carry the pulpit and lapel microphones only, with no music or band.
  - Feed it into **input 1** of the interface.
  - Di.Verse asks Chrome for a mono input. On many multi-channel interfaces that means input 1 only, so a feed on input 2 may never be heard.
- **Interface gain:** set the gain so normal preaching peaks in the green, never red. Then turn off direct monitoring and any "Air" effect.
- **Mac sample rate:** in macOS **Audio MIDI Setup**, set the interface to 48,000 Hz.
- **Mac input:** in macOS **System Settings → Sound → Input**, select the interface.
- **Di.Verse input:** in Di.Verse **Live Control**, leave the audio input on **System default**. This is the important choice:

| Di.Verse audio input | Live captions (fast, about 1 s) | Whisper (several seconds, needs a Groq key and internet) |
|---|---|---|
| System default, with the interface as the Mac's input | Yes: they hear the interface | Backup and second listen |
| The interface chosen in the Di.Verse list | **No**: Chrome's captions always listen to the Mac's default input, so Di.Verse turns them off | Every sentence (slower) |

Choosing the interface in Di.Verse's own list still works, but every reference then waits for Whisper.

**Permissions and settings**

- Chrome: the site's microphone permission is set to Allow.
- macOS: **Privacy & Security → Microphone → Google Chrome** is on.
- Settings: a Groq key is saved. Whisper double-check is off unless a step asks for it.

**Projection**

- Open `/projection` on the projector or front-of-house screen, and the vMix overlay if it's used.

**Timings**

- Open Chrome DevTools → Console on the Operator page.
- After each block of steps, run `DiVerseLatencyReport()` and copy the medians and p95 figures into the table. These are Track A's timing phases.

## 2. Outcome codes

- `PASS`: as expected.
- `DEGRADED`: works, but slower or needs a click.
- `FAIL`: doesn't work.
- `NA`: couldn't be run (say why).

## 3. Steps

| # | Step | Expected | Record |
|---|---|---|---|
| H1 | **Cold start:** quit Chrome, open the Operator page, press **Start** | Label reads "Listening...", engine "Live captions · Whisper standby", the meter moves with speech | Outcome, `mic.start.ready`, `mic.firstAudioHeartbeat` |
| H2 | **Warm Stop / Start × 10**, about 2 s apart | Every start succeeds; the Mac's orange microphone dot goes off after each Stop | Outcome, start median/p95 |
| H3 | **Double click** on Start | One session only; the button shows "Starting…" briefly | Outcome |
| H4 | **Captions healthy:** read "turn with me to Romans 8:28" through the desk | In the queue (or on screen with Auto-push) in about 1 to 2 s; no "[WHISPER" line for that sentence | Outcome, seconds from end of sentence to queue (stopwatch) |
| H5 | **Garbled reference:** read "Romans ate twenty ate" | A "[ listened again: … ]" line appears once; the reference is queued | Outcome, count of "listened again" lines |
| H6 | **Whisper double-check:** turn it on in Settings, read two references | "[WHISPER CHECK" lines appear; each reference is queued once | Outcome |
| H7 | **Interface chosen in Di.Verse's list:** Stop, choose the interface, Start, read a reference | Engine "Whisper"; reference queued after Whisper replies | Outcome, seconds to queue |
| H8 | **Permission denied:** block the microphone in Chrome's site settings, press Start | Message explains Chrome *and* macOS permission; button back to Start. Re-allow afterwards | Outcome |
| H9 | **Unplug the USB interface while listening (interface chosen in the list)** | Label "Audio input not connected", message says it will resume; the laptop microphone is **not** used | Outcome |
| H10 | **Plug it back in** | "[ Audio input reconnected: listening again ]" within about 2 s, engine "Whisper" again | Outcome, seconds to resume |
| H11 | **Unplug while on System default** | macOS moves to the built-in microphone; Di.Verse restarts on it and says "Listening restarted on a different input" | Outcome |
| H12 | **Interface busy:** open another app that takes the interface exclusively (if any), press Start | Message: in use by another app | Outcome or NA |
| H13 | **Switch input mid-service:** change the list while listening | The alert asks for Stop and Start; after that the new input is heard | Outcome |
| H14 | **Slow network:** turn on macOS Network Link Conditioner, "Very Bad Network", and read references | Captions may lag; Whisper lags more; **nothing heard earlier replaces a verse pushed since**; with Wi-Fi off the status reads "OFFLINE — manual only" and manual search still works | Outcome, worst seconds to queue |
| H15 | **Projection under push:** push 20 verses from the queue or search while listening | Each appears on the projector without a visible delay; vMix overlay too | Outcome, any stutter seen |
| H16 | **Prolonged listening:** leave it running through a 60 to 90 minute rehearsal or service | Still listening at the end; transcript "Watchdog" lines: count; captions keep writing | Outcome, watchdog count, duration |
| H17 | **Display sleep:** let the Mac's display sleep for 2 minutes while listening, then wake it | Listening continues, or restarts by itself within about 30 s (watchdog) | Outcome, seconds to recover |
| H18 | **No signal:** mute the desk send while listening for 1 minute | Meter flat, "VAD: silence"; listening state unchanged (Di.Verse can't tell a muted desk from silence: watch the meter) | Outcome |

## 4. Results table

| Date | Mac / macOS | Chrome | Interface + routing | Step | Outcome | Timing | Notes (no transcript text) |
|---|---|---|---|---|---|---|---|
| | | | | H1 | | | |

## 5. What the automated harness already covers (and what it cannot)

`node test/browser/mic-lifecycle.js [results.json]` runs the same lifecycle in Chromium with a fake device. It covers start and stop, double start, permission and device errors, unplugging and replugging, captions healthy, deaf or blocked, the second listen, slow Whisper, projection under push, a prolonged run and watchdog recovery. Set `MIC_LONG_SECONDS` for longer runs.

It cannot check:
- real CoreAudio and USB behaviour, such as how quickly macOS reports an unplug and whether the track ends;
- Chrome's real speech recognition accuracy or its network dependence;
- the real permission prompt;
- real Groq latency;
- the front-of-house display chain.

Those need the steps above, on the church hardware.
